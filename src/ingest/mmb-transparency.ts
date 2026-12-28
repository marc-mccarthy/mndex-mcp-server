import { withCookieJar } from './cookie-jar.js';
import { parseCsv } from './csv.js';
import type { SourceFetch } from './fetch.js';
import { agencyId, blankToNull, centralDate, contentHash, isBusinessName, normalizeName } from './normalize.js';
import { countRead, type Skips, skip } from './skips.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'mmb-transparency';
const BASE_URL = 'https://transparency.systems.state.mn.us/analytics/';
export const ENTRY_URL = `${BASE_URL}TransPortalPublicEntry?Dashboard&PortalPath=${encodeURIComponent('/shared/Citizens Portal/_portal/Payments')}`;
const CONTRACTS_PATH = '/shared/Citizens Portal/Contracts/Contracts 2.0 - Main Report';
const PAYMENTS_PATH = '/shared/Citizens Portal/Payments/Payments 5.2 - by Payee';
// Four statements a row, plus agency seeds, keeps a batch near 400; each batch is one D1 query.
const CHUNK_ROWS = 100;
const DATE_TIME = /^(\d{4}-\d{2}-\d{2}) \d{2}:\d{2}:\d{2}$/;

export function contractsUrl(): string {
  return `${BASE_URL}saw.dll?Go&Path=${encodeURIComponent(CONTRACTS_PATH)}&Format=csv`;
}

// Action=Navigate makes OBIEE apply the P0-P3 filter on the report's prompted column; without it the filter is ignored.
export function paymentsUrl(budgetYear: number): string {
  const filter = `P0=1&P1=eq&P2=${encodeURIComponent('"Budget Calendar"."Budget Period"')}&P3=${encodeURIComponent(`"${budgetYear}"`)}`;
  return `${BASE_URL}saw.dll?Go&Path=${encodeURIComponent(PAYMENTS_PATH)}&Action=Navigate&Format=csv&${filter}`;
}

// Minnesota's budget year starts July 1: December 2026 is in budget year 2027.
export function currentBudgetYear(now: string): number {
  const [year, month] = centralDate(new Date(now)).split('-').map(Number);
  return month >= 7 ? year + 1 : year;
}

export interface PaymentRow {
  payee_name: string;
  payee_name_norm: string | null;
  budget_year: number;
  amount_cents: number;
}

export interface ContractRow {
  contract_number: string;
  agency_name: string | null;
  agency_id: string | null;
  title: string | null;
  contract_type: string | null;
  awardee_name: string | null;
  awardee_name_norm: string | null;
  award_cents: number | null;
  starts_on: string | null;
  ends_on: string | null;
}

type Step = { kind: 'payments'; budgetYear: number } | { kind: 'contracts' };

interface Cursor {
  passStartedAt: string;
  steps: Step[];
  step: number;
  after: string | null;
}

function cents(value: string, what: string): number | null {
  const text = value.trim();
  if (text === '') return null;
  const amount = Number(text);
  if (!Number.isFinite(amount)) throw new Error(`${SOURCE_ID}: ${what} is not a number: "${value}"`);
  return Math.round(amount * 100);
}

function dateOf(value: string, what: string): string | null {
  const text = value.trim();
  if (text === '') return null;
  const match = DATE_TIME.exec(text);
  if (match === null) throw new Error(`${SOURCE_ID}: ${what} is not YYYY-MM-DD HH:MM:SS: "${value}"`);
  return match[1];
}

function columnIndex(header: string[], names: string[], what: string): number[] {
  return names.map((name) => {
    const at = header.indexOf(name);
    if (at < 0) throw new Error(`${SOURCE_ID}: the ${what} export has no ${name} column`);
    return at;
  });
}

async function signIn(fetch: SourceFetch): Promise<void> {
  const response = await fetch(ENTRY_URL);
  await response.body?.cancel();
  if (!response.ok) throw new Error(`${SOURCE_ID}: the guest sign-in answered HTTP ${response.status}`);
}

async function fetchCsv(fetch: SourceFetch, url: string, what: string): Promise<string[][]> {
  const response = await fetch(url);
  if (!response.ok || response.body === null) throw new Error(`${SOURCE_ID}: the ${what} export answered HTTP ${response.status}`);
  const type = response.headers.get('Content-Type') ?? '';
  if (!type.includes('text/csv')) {
    const text = await response.text();
    if (text.includes('browser is not supported')) {
      throw new Error(
        `${SOURCE_ID}: Oracle BI refused the user agent, even with the Firefox/<version> token src/ingest/fetch.ts adds for it`,
      );
    }
    throw new Error(`${SOURCE_ID}: the ${what} export answered ${type || 'no content type'} instead of CSV`);
  }
  const records: string[][] = [];
  for await (const values of parseCsv(response.body)) records.push(values);
  if (records.length < 2) throw new Error(`${SOURCE_ID}: the ${what} export has no rows; refusing to treat every row as removed`);
  return records;
}

// The by-payee report has one total per payee name; names that differ only by surrounding spaces are summed into one row.
export function toPaymentRows(records: string[][], budgetYear: number): Map<string, PaymentRow> {
  const [payee, amount] = columnIndex(records[0], ['Payee', 'Payment Amount'], 'payments');
  const rows = new Map<string, PaymentRow>();
  for (const values of records.slice(1)) {
    const name = blankToNull(values[payee]);
    if (name === null) throw new Error(`${SOURCE_ID}: a ${budgetYear} payment row has no payee`);
    const amountCents = cents(values[amount] ?? '', `the ${budgetYear} payment to ${name}`);
    if (amountCents === null) throw new Error(`${SOURCE_ID}: the ${budgetYear} payment to ${name} has no amount`);
    const key = `${budgetYear}:${name}`;
    const row = rows.get(key);
    if (row) row.amount_cents += amountCents;
    else rows.set(key, { payee_name: name, payee_name_norm: normalizeName(name), budget_year: budgetYear, amount_cents: amountCents });
  }
  return rows;
}

// A row whose short Contract Id is blank is skipped: Oracle BI's SUBSTRING gives nothing for a short raw id (73853 and
// 00000 on 2026-12-07), and contracts are never marked removed, so leaving it out loses only that row.
export function toContractRows(records: string[][], holder: { skips?: Skips } = {}): Map<string, ContractRow> {
  const names = ['Contract Id', 'Start Date', 'End Date', 'Contract Type', 'Payee', 'Total Contract Amount', 'Agency'];
  const [id, start, end, type, payee, total, agency] = columnIndex(records[0], names, 'contracts');
  const rows = new Map<string, ContractRow>();
  for (const values of records.slice(1)) {
    const number = blankToNull(values[id]);
    const awardee = blankToNull(values[payee]);
    if (number === null) {
      skip(holder, `${SOURCE_ID}: a contract row for ${awardee ?? 'no payee'} has no Contract Id`);
      continue;
    }
    countRead(holder);
    const agencyName = blankToNull(values[agency]);
    const contractType = blankToNull(values[type]);
    const row: ContractRow = {
      contract_number: number,
      agency_name: agencyName,
      agency_id: agencyName === null ? null : `state-${agencyId(agencyName)}`,
      title: contractType,
      contract_type: contractType,
      awardee_name: awardee,
      awardee_name_norm: normalizeName(awardee),
      award_cents: cents(values[total] ?? '', `contract ${number}'s Total Contract Amount`),
      starts_on: dateOf(values[start] ?? '', `contract ${number}'s Start Date`),
      ends_on: dateOf(values[end] ?? '', `contract ${number}'s End Date`),
    };
    const seen = rows.get(number);
    if (seen !== undefined && JSON.stringify(seen) !== JSON.stringify(row)) {
      throw new Error(`${SOURCE_ID}: Contract Id ${number} appears twice with different values`);
    }
    rows.set(number, row);
  }
  return rows;
}

const upsertSql = (table: string, columns: readonly string[]) =>
  recordUpsert(`INSERT INTO ${table} (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at, ${columns.join(', ')})
  VALUES (${Array(7 + columns.length)
    .fill('?')
    .join(', ')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, source_as_of = excluded.source_as_of,
    removed_at = NULL,
    changed_at = CASE WHEN ${table}.content_hash = excluded.content_hash THEN ${table}.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${columns.map((column) => `${column} = excluded.${column}`).join(', ')}`);
const peopleDelete = (table: string) => `DELETE FROM people_index WHERE record_table = '${table}' AND record_id IN
  (SELECT id FROM ${table} WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1 AND (content_hash <> ?2 OR removed_at IS NOT NULL))`;
const peopleInsert = (table: string, role: string) => `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id, source_as_of, first_seen_at)
  SELECT ?1, ?2, ?3, '${role}', '${table}', id, NULL, source_id, source_as_of, ?4 FROM ${table}
  WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?5 AND NOT EXISTS
    (SELECT 1 FROM people_index p WHERE p.record_table = '${table}' AND p.record_id = ${table}.id AND p.role = '${role}')`;

const PAYMENT_COLUMNS = ['payer_agency_id', 'payee_name', 'payee_name_norm', 'budget_year', 'amount_cents'] as const;
const AWARD_COLUMNS = [
  'agency_id',
  'title',
  'contract_number',
  'awardee_name',
  'awardee_name_norm',
  'award_cents',
  'contract_type',
  'starts_on',
  'ends_on',
] as const;
const PAYMENT_UPSERT = upsertSql('payments', PAYMENT_COLUMNS);
const AWARD_UPSERT = upsertSql('contract_awards', AWARD_COLUMNS);
const AGENCY_INSERT = "INSERT INTO agencies (agency_id, name, level) VALUES (?, ?, 'state') ON CONFLICT (agency_id) DO NOTHING";

function personStatements(context: IngestContext, table: string, role: string, id: string, name: string | null, norm: string | null) {
  if (name === null || norm === null) return [];
  const kind = isBusinessName(name) ? 'business' : 'unknown';
  return [context.db.prepare(peopleInsert(table, role)).bind(name, norm, kind, context.now, id)];
}

async function paymentStatements(context: IngestContext, id: string, row: PaymentRow): Promise<D1PreparedStatement[]> {
  const { db, now } = context;
  const values = ['state-mn', row.payee_name, row.payee_name_norm, row.budget_year, row.amount_cents];
  const hash = await contentHash(values);
  return [
    db.prepare(peopleDelete('payments')).bind(id, hash),
    ...upsertStatements(db, PAYMENT_UPSERT, SOURCE_ID, id, now, null, hash, now, now, ...values),
    ...personStatements(context, 'payments', 'payment_payee', id, row.payee_name, row.payee_name_norm),
  ];
}

async function contractStatements(context: IngestContext, id: string, row: ContractRow): Promise<D1PreparedStatement[]> {
  const { db, now } = context;
  const values = AWARD_COLUMNS.map((column) => row[column]);
  const hash = await contentHash(values);
  return [
    db.prepare(peopleDelete('contract_awards')).bind(id, hash),
    ...upsertStatements(db, AWARD_UPSERT, SOURCE_ID, id, now, null, hash, now, now, ...values),
    ...personStatements(context, 'contract_awards', 'contract_payee', id, row.awardee_name, row.awardee_name_norm),
  ];
}

async function writeBatch(context: IngestContext, statements: D1PreparedStatement[]): Promise<number> {
  const results = await context.db.batch<{ changed_at?: string }>(statements);
  context.budget.queriesLeft -= 1;
  return results.filter((result) => result.results[0]?.changed_at === context.now).length;
}

// Rows go in key order and the cursor keeps the last key written, so a resumed tick skips what is done even if the export changed.
async function writeRows<T>(
  context: IngestContext,
  cursor: Cursor,
  rows: Map<string, T>,
  statementsFor: (id: string, row: T) => Promise<D1PreparedStatement[]>,
  extra: (rows: T[]) => D1PreparedStatement[],
): Promise<{ complete: boolean; rowsChanged: number }> {
  const keys = [...rows.keys()].filter((key) => cursor.after === null || key > cursor.after).sort();
  let rowsChanged = 0;
  for (let start = 0; start < keys.length; start += CHUNK_ROWS) {
    if (!hasBudget(context.budget)) return { complete: false, rowsChanged };
    const chunk = keys.slice(start, start + CHUNK_ROWS);
    const chunkRows = chunk.map((key) => rows.get(key) as T);
    const statements = [...extra(chunkRows)];
    for (const key of chunk) statements.push(...(await statementsFor(key, rows.get(key) as T)));
    rowsChanged += await writeBatch(context, statements);
    cursor.after = chunk[chunk.length - 1];
  }
  return { complete: true, rowsChanged };
}

function agencyStatements(context: IngestContext, rows: ContractRow[]): D1PreparedStatement[] {
  const agencies = new Map<string, string>();
  for (const row of rows) if (row.agency_id !== null && row.agency_name !== null) agencies.set(row.agency_id, row.agency_name);
  return [...agencies].map(([id, name]) => context.db.prepare(AGENCY_INSERT).bind(id, name));
}

// A budget year's export is complete, so payees missing from it since the pass began are marked removed.
async function markPaymentsRemoved(context: IngestContext, budgetYear: number, passStartedAt: string): Promise<number> {
  const { db, now } = context;
  const gone = `source_id = '${SOURCE_ID}' AND budget_year = ?1 AND removed_at IS NULL AND fetched_at < ?2`;
  const results = await db.batch([
    db
      .prepare(`UPDATE people_index SET removed_at = ?3 WHERE record_table = 'payments' AND removed_at IS NULL
        AND record_id IN (SELECT id FROM payments WHERE ${gone})`)
      .bind(budgetYear, passStartedAt, now),
    db.prepare(`UPDATE payments SET removed_at = ?3 WHERE ${gone}`).bind(budgetYear, passStartedAt, now),
  ]);
  context.budget.queriesLeft -= 1;
  return results[1].meta.changes;
}

async function runStep(context: IngestContext, fetch: SourceFetch, cursor: Cursor, step: Step) {
  if (step.kind === 'contracts') {
    const rows = toContractRows(await fetchCsv(fetch, contractsUrl(), 'contracts'), context);
    return writeRows(
      context,
      cursor,
      rows,
      (id, row) => contractStatements(context, id, row),
      (chunk) => agencyStatements(context, chunk),
    );
  }
  const rows = toPaymentRows(await fetchCsv(fetch, paymentsUrl(step.budgetYear), `${step.budgetYear} payments`), step.budgetYear);
  const result = await writeRows(
    context,
    cursor,
    rows,
    (id, row) => paymentStatements(context, id, row),
    () => [context.db.prepare(AGENCY_INSERT).bind('state-mn', 'State of Minnesota')],
  );
  if (!result.complete || !hasBudget(context.budget)) return { complete: false, rowsChanged: result.rowsChanged };
  return { complete: true, rowsChanged: result.rowsChanged + (await markPaymentsRemoved(context, step.budgetYear, cursor.passStartedAt)) };
}

function readCursor(cursor: string | null, now: string): Cursor {
  if (cursor !== null) return JSON.parse(cursor);
  const year = currentBudgetYear(now);
  const steps: Step[] = [{ kind: 'payments', budgetYear: year - 1 }, { kind: 'payments', budgetYear: year }, { kind: 'contracts' }];
  return { passStartedAt: now, steps, step: 0, after: null };
}

// One pass: payments for the prior and current budget years, then contracts. The contracts export stops at about
// 35,620 rows of all years, so contracts it leaves out are never marked removed.
export async function ingestMmbTransparency(context: IngestContext): Promise<IngestResult> {
  const cursor = readCursor(context.cursor, context.now);
  let rowsChanged = 0;
  const pause = (): IngestResult => ({ done: false, cursor: JSON.stringify(cursor), rowsChanged });
  if (!hasBudget(context.budget)) return pause();
  const fetch = withCookieJar(context.fetch);
  await signIn(fetch);
  while (cursor.step < cursor.steps.length) {
    if (!hasBudget(context.budget)) return pause();
    const result = await runStep(context, fetch, cursor, cursor.steps[cursor.step]);
    rowsChanged += result.rowsChanged;
    if (!result.complete) return pause();
    cursor.step += 1;
    cursor.after = null;
  }
  return { done: true, cursor: null, rowsChanged };
}

export const mmbTransparency: IngestSource = { id: SOURCE_ID, intervalHours: 24, run: ingestMmbTransparency };
