import { htmlToText } from './civicplus-bids.js';
import { withCookieJar } from './cookie-jar.js';
import { parseCsv } from './csv.js';
import type { SourceFetch } from './fetch.js';
import { agencyId, contentHash, isBusinessName, normalizeName, usDateToIso } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'mndot-lettings';
export const SEARCH_URL = 'https://transport.dot.state.mn.us/PostLetting/Abstract.aspx';
export const CSV_URL = 'https://transport.dot.state.mn.us/PostLetting/abstractCSV.aspx?ContractId=';
// MnDOT's firewall rejects every abstract CSV from letting years before 2016 (checked 2026-12-06).
export const FIRST_YEAR = 2016;
// The results grid's "Record Per page" option labelled All.
const ALL_ROWS = '20000';
export const CONTRACTS_PER_RUN = 150;
const CONTRACTS_PER_BATCH = 10;
const AGENCY_ID = agencyId('MnDOT');
const FIELD = 'ctl00$MainContent$';

const OPPORTUNITY_COLUMNS = [
  'agency_id',
  'department',
  'title',
  'description',
  'solicitation_type',
  'agency_number',
  'state_project_number',
  'status',
  'due_at',
  'detail_url',
] as const;
export type OpportunityRow = Record<(typeof OPPORTUNITY_COLUMNS)[number], string | null>;

const AWARD_COLUMNS = [
  'agency_id',
  'title',
  'contract_number',
  'state_project_number',
  'opportunity_source_record_id',
  'awardee_name',
  'awardee_name_norm',
  'awardee_ref',
  'award_cents',
  'bid_opened_on',
] as const;
export type AwardRow = Record<(typeof AWARD_COLUMNS)[number], string | number | null>;

export interface ListRow {
  contractId: string;
  lettingDate: string | null;
  spNumber: string | null;
  district: string | null;
  postedDate: string | null;
  jobDescription: string;
}

export interface Bidder {
  ref: string;
  name: string;
  cents: number | null;
}

export interface Abstract {
  contractId: string;
  jobDescription: string | null;
  county: string | null;
  bidders: Bidder[];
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
const OPPORTUNITY_UPSERT = upsertSql('opportunities', OPPORTUNITY_COLUMNS);
const AWARD_UPSERT = upsertSql('contract_awards', AWARD_COLUMNS);

// ?1 is the Contract Id throughout; ?2 is the new award hash in the stale-award statements.
const AWARD_ID = `SELECT id FROM contract_awards WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1`;
const STALE_AWARD_ID = `${AWARD_ID} AND content_hash <> ?2`;
const STALE_PEOPLE_DELETE = `DELETE FROM people_index WHERE (record_table = 'contract_awards' AND record_id IN (${STALE_AWARD_ID}))
  OR (record_table = 'award_bidders' AND record_id IN (SELECT id FROM award_bidders WHERE award_id IN (${STALE_AWARD_ID})))`;
const STALE_BIDDERS_DELETE = `DELETE FROM award_bidders WHERE award_id IN (${STALE_AWARD_ID})`;
const BIDDER_INSERT = `INSERT INTO award_bidders (source_id, award_id, rank, bidder_name, bidder_name_norm, bidder_ref, bid_cents)
  SELECT source_id, id, ?2, ?3, ?4, ?5, ?6 FROM contract_awards WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1 AND NOT EXISTS
    (SELECT 1 FROM award_bidders b WHERE b.award_id = contract_awards.id AND b.rank = ?2)`;
const AWARDEE_PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id, source_as_of, first_seen_at)
  SELECT ?2, ?3, ?4, 'awardee', 'contract_awards', id, ?5, source_id, source_as_of, ?6 FROM contract_awards
  WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1 AND NOT EXISTS
    (SELECT 1 FROM people_index p WHERE p.record_table = 'contract_awards' AND p.record_id = contract_awards.id AND p.role = 'awardee')`;
const BIDDER_PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id, source_as_of, first_seen_at)
  SELECT b.bidder_name, b.bidder_name_norm, ?3, 'bidder', 'award_bidders', b.id, ?4, a.source_id, a.source_as_of, ?5
  FROM award_bidders b JOIN contract_awards a ON a.id = b.award_id
  WHERE a.source_id = '${SOURCE_ID}' AND a.source_record_id = ?1 AND b.rank = ?2 AND NOT EXISTS
    (SELECT 1 FROM people_index p WHERE p.record_table = 'award_bidders' AND p.record_id = b.id)`;

const text = htmlToText;
const dateCell = (html: string): string | null => usDateToIso(text(html) ?? '');
const decode = (value: string) =>
  value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');

export function hiddenFields(html: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const match of html.matchAll(/<input type="hidden" name="([^"]+)" id="[^"]*" value="([^"]*)"/g)) fields[match[1]] = decode(match[2]);
  if (fields.__VIEWSTATE === undefined) throw new Error(`${SOURCE_ID}: the abstract search page has no __VIEWSTATE`);
  return fields;
}

export function lettingYears(html: string): number[] {
  const select = /<select name="ctl00\$MainContent\$drpLettingYear"[\s\S]*?<\/select>/.exec(html)?.[0] ?? '';
  return [...select.matchAll(/<option[^>]*value="(\d{4})"/g)].map((match) => Number(match[1]));
}

export function parseGrid(html: string): { rows: ListRow[]; total: number } {
  const rows: ListRow[] = [];
  for (const match of html.matchAll(
    /<td>([^<]*)<\/td><td[^>]*><a href="abstractCSV\.aspx\?ContractId=(\d+)"[^>]*>[\s\S]*?<\/a><\/td><td>[^<]*<\/td><td>([^<]*)<\/td><td>([^<]*)<\/td><td>([^<]*)<\/td><td>([\s\S]*?)<\/td>\s*<\/tr>/g,
  )) {
    rows.push({
      contractId: match[2],
      lettingDate: dateCell(match[1]),
      spNumber: text(match[3]),
      district: text(match[4]),
      postedDate: dateCell(match[5]),
      jobDescription: text(match[6]) ?? match[2],
    });
  }
  const total = /Total number of record\(s\) found\s*=\s*(\d+)/.exec(html);
  return { rows, total: total === null ? 0 : Number(total[1]) };
}

export function cents(amount: string): number | null {
  const match = /^\$?([\d,]+(?:\.\d+)?)$/.exec(amount.trim());
  return match === null ? null : Math.round(Number(match[1].replace(/,/g, '')) * 100);
}

// Three blocks of CSV: one header row with its values, the bid items, then the bidders, low bidder first.
export async function parseAbstract(body: ReadableStream<BufferSource>): Promise<Abstract> {
  const records: string[][] = [];
  for await (const record of parseCsv(body)) records.push(record);
  const [names = [], values = []] = records;
  const header = new Map(names.map((name, index) => [name.trim(), values[index]?.trim() || null]));
  const contractId = header.get('Contract Id');
  if (!contractId) throw new Error(`${SOURCE_ID}: the abstract CSV has no Contract Id header`);
  const start = records.findIndex((record) => record[0] === 'Bidder Number');
  const bidders = (start === -1 ? [] : records.slice(start + 1)).map(([ref, name, amount]) => ({
    ref: ref.trim(),
    name: name?.trim() ?? '',
    cents: cents(amount ?? ''),
  }));
  return {
    contractId,
    jobDescription: header.get('Job Description') ?? null,
    county: header.get('County') ?? null,
    bidders: bidders.filter((bidder) => bidder.name !== ''),
  };
}

export function toOpportunity(row: ListRow, abstract: Abstract): OpportunityRow {
  const county = abstract.county === null ? null : `County: ${abstract.county}`;
  const description = [abstract.jobDescription, county].filter((line) => line !== null).join('\n');
  return {
    agency_id: AGENCY_ID,
    department: row.district === null ? null : `${row.district} District`,
    title: row.jobDescription,
    description: description === '' ? null : description,
    solicitation_type: 'bid',
    agency_number: row.contractId,
    state_project_number: row.spNumber,
    status: 'awarded',
    due_at: row.lettingDate,
    detail_url: `${CSV_URL}${row.contractId}`,
  };
}

export function toAward(row: ListRow, abstract: Abstract): AwardRow {
  const low = abstract.bidders[0];
  return {
    agency_id: AGENCY_ID,
    title: row.jobDescription,
    contract_number: row.contractId,
    state_project_number: row.spNumber,
    opportunity_source_record_id: row.contractId,
    awardee_name: low?.name ?? null,
    awardee_name_norm: normalizeName(low?.name ?? null),
    awardee_ref: low?.ref ?? null,
    award_cents: low?.cents ?? null,
    bid_opened_on: row.lettingDate,
  };
}

const kindOf = (name: string) => (isBusinessName(name) ? 'business' : 'unknown');
const sharedKey = (ref: string) => (ref === '' ? null : `${SOURCE_ID}:${ref}`);

async function contractStatements(context: IngestContext, row: ListRow, abstract: Abstract): Promise<D1PreparedStatement[]> {
  const { db, now } = context;
  const asOf = row.postedDate;
  const opportunity = toOpportunity(row, abstract);
  const opportunityValues = OPPORTUNITY_COLUMNS.map((column) => opportunity[column]);
  const award = toAward(row, abstract);
  const awardValues = AWARD_COLUMNS.map((column) => award[column]);
  const hash = await contentHash([...awardValues, abstract.bidders]);
  const id = row.contractId;
  const statements = [
    ...upsertStatements(
      db,
      OPPORTUNITY_UPSERT,
      SOURCE_ID,
      id,
      now,
      asOf,
      await contentHash(opportunityValues),
      now,
      now,
      ...opportunityValues,
    ),
    db.prepare(STALE_PEOPLE_DELETE).bind(id, hash),
    db.prepare(STALE_BIDDERS_DELETE).bind(id, hash),
    ...upsertStatements(db, AWARD_UPSERT, SOURCE_ID, id, now, asOf, hash, now, now, ...awardValues),
  ];
  const low = abstract.bidders[0];
  if (low !== undefined && award.awardee_name_norm !== null) {
    statements.push(
      db.prepare(AWARDEE_PEOPLE_INSERT).bind(id, low.name, award.awardee_name_norm, kindOf(low.name), sharedKey(low.ref), now),
    );
  }
  for (const [index, bidder] of abstract.bidders.entries()) {
    const rank = index + 1;
    const nameNorm = normalizeName(bidder.name);
    statements.push(db.prepare(BIDDER_INSERT).bind(id, rank, bidder.name, nameNorm, bidder.ref || null, bidder.cents));
    if (nameNorm !== null)
      statements.push(db.prepare(BIDDER_PEOPLE_INSERT).bind(id, rank, kindOf(bidder.name), sharedKey(bidder.ref), now));
  }
  return statements;
}

async function readPage(fetch: SourceFetch, what: string, form?: Record<string, string>): Promise<string> {
  const init: RequestInit | undefined =
    form === undefined
      ? undefined
      : {
          method: 'POST',
          body: new URLSearchParams(form).toString(),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        };
  const response = await fetch(SEARCH_URL, init);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${what} answered HTTP ${response.status}`);
  return response.text();
}

// WebForms search: pick the year (a postback fills its letting dates), Go with All dates, then show every row on one page.
async function readYear(fetch: SourceFetch, year: number): Promise<ListRow[]> {
  const search = { [`${FIELD}rdAbstractSearch`]: '0', [`${FIELD}drpLettingYear`]: String(year) };
  const results = { ...search, [`${FIELD}drpLettingMonth`]: '0' };
  let html = await readPage(fetch, 'the abstract search page');
  html = await readPage(fetch, `the ${year} year postback`, {
    ...hiddenFields(html),
    ...search,
    __EVENTTARGET: `${FIELD}drpLettingYear`,
    __EVENTARGUMENT: '',
  });
  html = await readPage(fetch, `the ${year} search`, { ...hiddenFields(html), ...results, [`${FIELD}btnByLettingYear`]: 'Go!' });
  let grid = parseGrid(html);
  if (grid.total > grid.rows.length) {
    html = await readPage(fetch, `the ${year} all-rows postback`, {
      ...hiddenFields(html),
      ...results,
      [`${FIELD}drpPage`]: ALL_ROWS,
      __EVENTTARGET: `${FIELD}drpPage`,
      __EVENTARGUMENT: '',
    });
    grid = parseGrid(html);
  }
  if (grid.rows.length !== grid.total)
    throw new Error(`${SOURCE_ID}: ${year} lists ${grid.total} contracts but ${grid.rows.length} rows parsed`);
  return grid.rows;
}

async function readAbstract(fetch: SourceFetch, contractId: string): Promise<Abstract> {
  const response = await fetch(`${CSV_URL}${contractId}`);
  if (!response.ok) throw new Error(`${SOURCE_ID}: contract ${contractId} CSV answered HTTP ${response.status}`);
  const type = response.headers.get('Content-Type') ?? '';
  if (!/csv/i.test(type) || response.body === null) {
    const body = (await response.text()).replace(/\s+/g, ' ').slice(0, 120);
    throw new Error(`${SOURCE_ID}: contract ${contractId} CSV answered ${type || 'no content type'}: ${body}`);
  }
  const abstract = await parseAbstract(response.body);
  if (abstract.contractId !== contractId)
    throw new Error(`${SOURCE_ID}: asked for contract ${contractId} but the CSV is ${abstract.contractId}`);
  return abstract;
}

// The first load reads every year since FIRST_YEAR; later runs read last year and on, where new abstracts are posted.
function yearsToRead(listed: number[], context: IngestContext): number[] {
  const thisYear = Number(context.now.slice(0, 4));
  const from = context.firstLoad ? FIRST_YEAR : thisYear - 1;
  const resumeAt: number | null = context.cursor === null ? null : JSON.parse(context.cursor).year;
  return listed.filter((year) => year >= from && (resumeAt === null || year <= resumeAt)).sort((a, b) => b - a);
}

async function storedPostedDates(context: IngestContext): Promise<Map<string, string | null>> {
  const { results } = await context.db
    .prepare('SELECT source_record_id AS id, source_as_of FROM opportunities WHERE source_id = ?')
    .bind(SOURCE_ID)
    .all<{ id: string; source_as_of: string | null }>();
  context.budget.queriesLeft -= 1;
  return new Map(results.map((row) => [row.id, row.source_as_of]));
}

// Each pass reads the letting years newest first and fetches the abstract of every contract that is new or reposted.
// Abstracts are never withdrawn, so a contract missing from a list is left as it is.
async function run(context: IngestContext): Promise<IngestResult> {
  if (!hasBudget(context.budget)) return { done: false, cursor: context.cursor, rowsChanged: 0 };
  const fetch = withCookieJar(context.fetch);
  const years = yearsToRead(lettingYears(await readPage(fetch, 'the abstract search page')), context);
  if (!years.some((year) => year >= FIRST_YEAR)) throw new Error(`${SOURCE_ID}: the letting year list has no year from ${FIRST_YEAR}`);
  const stored = await storedPostedDates(context);
  let rowsChanged = 0;
  let fetched = 0;
  for (const year of years) {
    const pending = (await readYear(fetch, year)).filter(
      (row) => !stored.has(row.contractId) || stored.get(row.contractId) !== row.postedDate,
    );
    for (let start = 0; start < pending.length; start += CONTRACTS_PER_BATCH) {
      if (fetched >= CONTRACTS_PER_RUN || !hasBudget(context.budget)) return { done: false, cursor: JSON.stringify({ year }), rowsChanged };
      const statements: D1PreparedStatement[] = [];
      for (const row of pending.slice(start, start + CONTRACTS_PER_BATCH)) {
        statements.push(...(await contractStatements(context, row, await readAbstract(fetch, row.contractId))));
        fetched += 1;
      }
      const results = await context.db.batch<{ changed_at: string }>(statements);
      context.budget.queriesLeft -= 1;
      rowsChanged += results.filter((result) => result.results[0]?.changed_at === context.now).length;
    }
  }
  return { done: true, cursor: null, rowsChanged };
}

export const mndotLettings: IngestSource = { id: SOURCE_ID, intervalHours: 24 * 7, run };
