import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import {
  contractsUrl,
  currentBudgetYear,
  ENTRY_URL,
  ingestMmbTransparency,
  mmbTransparency,
  paymentsUrl,
} from '../src/ingest/mmb-transparency.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

const FIXTURE: { contractsCsv: string; paymentsByPayeeCsv: string } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'mmb-transparency.json'), 'utf8'),
);
const NOW = '2026-12-07T15:00:00Z';
const NEXT_DAY = '2026-12-08T15:00:00Z';
const SESSION = 'ORA_BIPS_NQID=guest123';
const CSV = { 'Content-Type': 'text/csv; charset=utf-8' };

interface FakeSource {
  payments: Record<number, string>;
  contracts: string;
  responses: Map<string, Response>;
  requests: { url: string; cookie: string | null }[];
}

function fakeSource(): FakeSource & { fetch: SourceFetch } {
  const source: FakeSource = {
    payments: { 2026: 'Payee,Payment Amount\nOLD VENDOR INC,100\n', 2027: FIXTURE.paymentsByPayeeCsv },
    contracts: FIXTURE.contractsCsv,
    responses: new Map(),
    requests: [],
  };
  const fetch: SourceFetch = async (url, init) => {
    const cookie = new Headers(init?.headers).get('Cookie');
    source.requests.push({ url, cookie });
    const override = source.responses.get(url);
    if (override) return override;
    if (url === ENTRY_URL) return new Response('<html>portal</html>', { headers: { 'Set-Cookie': `${SESSION}; path=/analytics` } });
    if (cookie !== SESSION) return new Response('<html>sign in</html>', { headers: { 'Content-Type': 'text/html' } });
    if (url === contractsUrl()) return new Response(`﻿${source.contracts}`, { headers: CSV });
    for (const [year, csv] of Object.entries(source.payments)) {
      if (url === paymentsUrl(Number(year))) return new Response(csv, { headers: CSV });
    }
    return new Response('missing', { status: 404 });
  };
  return Object.assign(source, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, now: string, cursor: string | null = null, queries = 900): IngestContext {
  return { db, fetch, now, cursor, firstLoad: cursor === null, budget: { deadline: Date.now() + 60_000, queriesLeft: queries } };
}

async function rows<T = Record<string, unknown>>(db: D1Database, sql: string): Promise<T[]> {
  return (await db.prepare(sql).all<T>()).results;
}

describe('mmb-transparency', () => {
  it('runs daily', () => {
    expect(mmbTransparency).toMatchObject({ id: 'mmb-transparency', intervalHours: 24 });
  });

  it('takes the budget year from the Central date, starting July 1', () => {
    expect(currentBudgetYear('2026-12-07T15:00:00Z')).toBe(2027);
    expect(currentBudgetYear('2026-06-30T12:00:00Z')).toBe(2026);
    expect(currentBudgetYear('2026-07-01T04:00:00Z')).toBe(2026);
    expect(currentBudgetYear('2026-07-01T06:00:00Z')).toBe(2027);
  });

  it('filters payments by budget year with Action=Navigate', () => {
    const url = new URL(paymentsUrl(2027));
    expect(url.searchParams.get('Action')).toBe('Navigate');
    expect(url.searchParams.get('Path')).toBe('/shared/Citizens Portal/Payments/Payments 5.2 - by Payee');
    expect(url.searchParams.get('P2')).toBe('"Budget Calendar"."Budget Period"');
    expect(url.searchParams.get('P3')).toBe('"2027"');
    expect(new URL(contractsUrl()).searchParams.get('Format')).toBe('csv');
  });

  it('signs in, then stores both budget years of payments and the contracts with their payees', async () => {
    const db = createTestDb();
    const source = fakeSource();
    const result = await ingestMmbTransparency(context(db, source.fetch, NOW));
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 9 });
    expect(source.requests.map((request) => request.url)).toEqual([ENTRY_URL, paymentsUrl(2026), paymentsUrl(2027), contractsUrl()]);
    expect(source.requests.slice(1).every((request) => request.cookie === SESSION)).toBe(true);

    expect(
      await rows(
        db,
        'SELECT source_record_id, payer_agency_id, payee_name, payee_name_norm, budget_year, amount_cents FROM payments ORDER BY id',
      ),
    ).toEqual([
      {
        source_record_id: '2026:OLD VENDOR INC',
        payer_agency_id: 'state-mn',
        payee_name: 'OLD VENDOR INC',
        payee_name_norm: 'OLD VENDOR',
        budget_year: 2026,
        amount_cents: 10000,
      },
      {
        source_record_id: '2027:#1 SAMPLE SAFETY INC',
        payer_agency_id: 'state-mn',
        payee_name: '#1 SAMPLE SAFETY INC',
        payee_name_norm: '1 SAMPLE SAFETY',
        budget_year: 2027,
        amount_cents: 836000,
      },
      {
        source_record_id: '2027:DEMO PAVING, INC',
        payer_agency_id: 'state-mn',
        payee_name: 'DEMO PAVING, INC',
        payee_name_norm: 'DEMO PAVING',
        budget_year: 2027,
        amount_cents: 5491559,
      },
      {
        source_record_id: '2027:DOE JANE',
        payer_agency_id: 'state-mn',
        payee_name: 'DOE JANE',
        payee_name_norm: 'DOE JANE',
        budget_year: 2027,
        amount_cents: 71000,
      },
      {
        source_record_id: '2027:EXAMPLE SENIOR LIVING LLC',
        payer_agency_id: 'state-mn',
        payee_name: 'EXAMPLE SENIOR LIVING LLC',
        payee_name_norm: 'EXAMPLE SENIOR LIVING',
        budget_year: 2027,
        amount_cents: 192452047,
      },
    ]);

    expect(
      await rows(
        db,
        `SELECT source_record_id, agency_id, title, contract_number, awardee_name, awardee_name_norm, award_cents, contract_type,
          starts_on, ends_on, awarded_on FROM contract_awards WHERE source_record_id = '0000900002'`,
      ),
    ).toEqual([
      {
        source_record_id: '0000900002',
        agency_id: 'state-admin-facilities-management',
        title: 'ALP - Agency Service Contract',
        contract_number: '0000900002',
        awardee_name: 'SAMPLE BUILDERS, INC',
        awardee_name_norm: 'SAMPLE BUILDERS',
        award_cents: 20703312,
        contract_type: 'ALP - Agency Service Contract',
        starts_on: '2025-05-26',
        ends_on: '2027-05-25',
        awarded_on: null,
      },
    ]);
    expect(await rows(db, "SELECT award_cents FROM contract_awards WHERE source_record_id = '0000900004'")).toEqual([{ award_cents: 150 }]);
    expect(await rows(db, 'SELECT agency_id, name, level FROM agencies ORDER BY agency_id')).toEqual([
      { agency_id: 'state-admin-facilities-management', name: 'Admin - Facilities Management', level: 'state' },
      { agency_id: 'state-example-board', name: 'Example Board', level: 'state' },
      { agency_id: 'state-mn', name: 'State of Minnesota', level: 'state' },
      { agency_id: 'state-natural-resources-department', name: 'Natural Resources Department', level: 'state' },
    ]);

    expect(
      await rows(
        db,
        "SELECT name, entity_kind, role, record_table, shared_key FROM people_index WHERE name IN ('DOE JANE', 'SAMPLE BUILDERS, INC') ORDER BY name",
      ),
    ).toEqual([
      { name: 'DOE JANE', entity_kind: 'unknown', role: 'payment_payee', record_table: 'payments', shared_key: null },
      { name: 'SAMPLE BUILDERS, INC', entity_kind: 'business', role: 'contract_payee', record_table: 'contract_awards', shared_key: null },
    ]);
    expect(await rows(db, 'SELECT role, count(*) AS n FROM people_index GROUP BY role ORDER BY role')).toEqual([
      { role: 'contract_payee', n: 4 },
      { role: 'payment_payee', n: 5 },
    ]);
  });

  it('changes nothing on a rerun of the same exports', async () => {
    const db = createTestDb();
    const source = fakeSource();
    await ingestMmbTransparency(context(db, source.fetch, NOW));
    const result = await ingestMmbTransparency(context(db, source.fetch, NEXT_DAY, null));
    expect(result.rowsChanged).toBe(0);
    expect(await rows(db, `SELECT DISTINCT changed_at FROM payments UNION SELECT DISTINCT changed_at FROM contract_awards`)).toEqual([
      { changed_at: NOW },
    ]);
    expect(await db.prepare('SELECT count(*) AS n FROM people_index').first('n')).toBe(9);
  });

  it('marks payees gone from a budget year removed, updates changed amounts, and never removes contracts', async () => {
    const db = createTestDb();
    const source = fakeSource();
    await ingestMmbTransparency(context(db, source.fetch, NOW));
    source.payments[2027] = 'Payee,Payment Amount\nDOE JANE,900\n';
    source.contracts = FIXTURE.contractsCsv.split('\n').slice(0, 2).join('\n');
    const result = await ingestMmbTransparency(context(db, source.fetch, NEXT_DAY, null));
    expect(result.rowsChanged).toBe(4);
    expect(
      await rows(
        db,
        'SELECT source_record_id, amount_cents, changed_at, removed_at FROM payments WHERE budget_year = 2027 ORDER BY source_record_id',
      ),
    ).toEqual([
      { source_record_id: '2027:#1 SAMPLE SAFETY INC', amount_cents: 836000, changed_at: NOW, removed_at: NEXT_DAY },
      { source_record_id: '2027:DEMO PAVING, INC', amount_cents: 5491559, changed_at: NOW, removed_at: NEXT_DAY },
      { source_record_id: '2027:DOE JANE', amount_cents: 90000, changed_at: NEXT_DAY, removed_at: null },
      { source_record_id: '2027:EXAMPLE SENIOR LIVING LLC', amount_cents: 192452047, changed_at: NOW, removed_at: NEXT_DAY },
    ]);
    const removed = db.prepare("SELECT count(*) AS n FROM people_index WHERE role = 'payment_payee' AND removed_at = ?").bind(NEXT_DAY);
    expect(await removed.first('n')).toBe(3);
    expect(await rows(db, "SELECT name FROM people_index WHERE name = 'DOE JANE' AND removed_at IS NULL")).toEqual([{ name: 'DOE JANE' }]);
    expect(await db.prepare('SELECT count(*) AS n FROM contract_awards WHERE removed_at IS NULL').first('n')).toBe(4);
  });

  it('sums payees whose names differ only by surrounding spaces', async () => {
    const db = createTestDb();
    const source = fakeSource();
    source.payments[2027] = 'Payee,Payment Amount\n ACME INC,10.5\nACME INC,-0.25\n';
    await ingestMmbTransparency(context(db, source.fetch, NOW));
    expect(await rows(db, 'SELECT source_record_id, amount_cents FROM payments WHERE budget_year = 2027')).toEqual([
      { source_record_id: '2027:ACME INC', amount_cents: 1025 },
    ]);
  });

  it('resumes after the last payee written when the query budget runs out', async () => {
    const db = createTestDb();
    const source = fakeSource();
    const names = Array.from({ length: 150 }, (_, index) => `VENDOR ${String(index).padStart(3, '0')} INC`);
    source.payments[2026] = `Payee,Payment Amount\n${names.map((name) => `${name},1`).join('\n')}\n`;
    const first = await ingestMmbTransparency(context(db, source.fetch, NOW, null, 1));
    expect(first.done).toBe(false);
    expect(JSON.parse(first.cursor as string)).toMatchObject({ passStartedAt: NOW, step: 0, after: '2026:VENDOR 099 INC' });
    expect(await db.prepare('SELECT count(*) AS n FROM payments').first('n')).toBe(100);

    const second = await ingestMmbTransparency(context(db, source.fetch, '2026-12-07T16:00:00Z', first.cursor));
    expect(second).toMatchObject({ done: true, cursor: null });
    expect(await db.prepare('SELECT count(*) AS n FROM payments WHERE budget_year = 2026 AND removed_at IS NULL').first('n')).toBe(150);
    expect(await db.prepare('SELECT count(*) AS n FROM payments WHERE budget_year = 2027').first('n')).toBe(4);
  });

  it('resumes the contracts step after the last contract written, seeding agencies in every chunk', async () => {
    const db = createTestDb();
    const source = fakeSource();
    const [header] = FIXTURE.contractsCsv.split('\n');
    const contract = (index: number) => {
      const id = String(900_100 + index).padStart(10, '0');
      return `${id},2026-07-01 00:00:00,2027-06-30 00:00:00,PT - Prof/Tech Services Contract,VENDOR ${index} LLC,1,Payments,${id.padStart(25, '0')},Agency ${index % 120}`;
    };
    source.contracts = `${header}\n${Array.from({ length: 150 }, (_, index) => contract(index)).join('\n')}\n`;
    // Two payment years take two batches and two removal checks; one more batch writes the first 100 contracts.
    const first = await ingestMmbTransparency(context(db, source.fetch, NOW, null, 5));
    expect(JSON.parse(first.cursor as string)).toMatchObject({ step: 2, after: '0000900199' });
    expect(await db.prepare('SELECT count(*) AS n FROM contract_awards').first('n')).toBe(100);
    expect(await db.prepare("SELECT count(*) AS n FROM agencies WHERE agency_id LIKE 'state-agency-%'").first('n')).toBe(100);

    const second = await ingestMmbTransparency(context(db, source.fetch, NOW, first.cursor));
    expect(second.done).toBe(true);
    expect(await db.prepare('SELECT count(*) AS n FROM contract_awards').first('n')).toBe(150);
    expect(await db.prepare("SELECT count(*) AS n FROM agencies WHERE agency_id LIKE 'state-agency-%'").first('n')).toBe(120);
    expect(await db.prepare("SELECT count(*) AS n FROM people_index WHERE role = 'contract_payee'").first('n')).toBe(150);
  });

  it('keeps one row for a contract listed twice with the same values', async () => {
    const db = createTestDb();
    const source = fakeSource();
    const [header, firstRow] = FIXTURE.contractsCsv.split('\n');
    source.contracts = `${header}\n${firstRow}\n${firstRow}\n`;
    await ingestMmbTransparency(context(db, source.fetch, NOW));
    expect(await rows(db, 'SELECT source_record_id FROM contract_awards')).toEqual([{ source_record_id: '0000900001' }]);
  });

  it('skips and counts a contract row with no Contract Id, as Oracle BI gives for a short raw id, and stores the rest', async () => {
    const db = createTestDb();
    const source = fakeSource();
    const [header, firstRow] = FIXTURE.contractsCsv.split('\n');
    source.contracts = `${header}\n${firstRow}\n,2014-01-03 00:00:00,2014-12-31 00:00:00,GRK - Grant Agreement,SAINT ELIZABETHS MEDICAL CENTER,15000,Payments,73853,Health Department\n,,,,,,Payments,00000,\n`;
    const run = context(db, source.fetch, NOW);
    await ingestMmbTransparency(run);
    expect(await rows(db, 'SELECT source_record_id FROM contract_awards')).toEqual([{ source_record_id: '0000900001' }]);
    expect(run.skips).toMatchObject({
      checked: 3,
      skipped: 2,
      first: 'mmb-transparency: a contract row for SAINT ELIZABETHS MEDICAL CENTER has no Contract Id',
    });
  });

  it('stores a contract with blank or missing fields as nulls, with no agency or people row', async () => {
    const db = createTestDb();
    const source = fakeSource();
    const [header] = FIXTURE.contractsCsv.split('\n');
    source.contracts = `${header}\n0000900500,,,,,,Payments,0000000000000000000900500,\n0000900501\n`;
    await ingestMmbTransparency(context(db, source.fetch, NOW));
    const empty = { agency_id: null, title: null, awardee_name: null, award_cents: null, starts_on: null, ends_on: null };
    expect(
      await rows(db, 'SELECT agency_id, title, awardee_name, award_cents, starts_on, ends_on FROM contract_awards ORDER BY id'),
    ).toEqual([empty, empty]);
    expect(await db.prepare("SELECT count(*) AS n FROM people_index WHERE role = 'contract_payee'").first('n')).toBe(0);
    expect(
      await db.prepare("SELECT count(*) AS n FROM agencies WHERE agency_id LIKE 'state-%' AND agency_id <> 'state-mn'").first('n'),
    ).toBe(0);
  });

  it('pauses before the first export when the deadline passes during sign-in', async () => {
    const source = fakeSource();
    const run = context(createTestDb(), source.fetch, NOW);
    run.fetch = async (url, init) => {
      const response = await source.fetch(url, init);
      run.budget.deadline = 0;
      return response;
    };
    const result = await ingestMmbTransparency(run);
    expect(result.done).toBe(false);
    expect(JSON.parse(result.cursor as string)).toMatchObject({ step: 0, after: null });
    expect(source.requests.map((request) => request.url)).toEqual([ENTRY_URL]);
  });

  it('waits for the next tick before marking removals when a year finishes without budget left', async () => {
    const db = createTestDb();
    const source = fakeSource();
    const first = await ingestMmbTransparency(context(db, source.fetch, NOW, null, 1));
    expect(JSON.parse(first.cursor as string)).toMatchObject({ step: 0, after: '2026:OLD VENDOR INC' });
    const second = await ingestMmbTransparency(context(db, source.fetch, NOW, first.cursor));
    expect(second.done).toBe(true);
    expect(await db.prepare('SELECT count(*) AS n FROM payments WHERE removed_at IS NOT NULL').first('n')).toBe(0);
  });

  it('pauses without a request when the budget is already spent', async () => {
    const source = fakeSource();
    const result = await ingestMmbTransparency(context(createTestDb(), source.fetch, NOW, null, 0));
    expect(result.done).toBe(false);
    expect(source.requests).toEqual([]);
  });

  it('says what Oracle BI wants when it refuses the user agent', async () => {
    const source = fakeSource();
    source.responses.set(
      paymentsUrl(2026),
      new Response('<html>Your browser is not supported by Oracle BI Presentation Services.</html>', {
        headers: { 'Content-Type': 'text/html' },
      }),
    );
    await expect(ingestMmbTransparency(context(createTestDb(), source.fetch, NOW))).rejects.toThrow(
      'Oracle BI refused the user agent, even with the Firefox/<version> token src/ingest/fetch.ts adds for it',
    );
  });

  it.each([
    ['a failed sign-in', ENTRY_URL, () => new Response('down', { status: 503 }), /guest sign-in answered HTTP 503/],
    ['an HTTP error', paymentsUrl(2026), () => new Response('down', { status: 500 }), /2026 payments export answered HTTP 500/],
    [
      'an HTML page',
      contractsUrl(),
      () => new Response('<html>sign in</html>', { headers: { 'Content-Type': 'text/html' } }),
      /contracts export answered text\/html instead of CSV/,
    ],
    ['an empty export', paymentsUrl(2026), () => new Response('Payee,Payment Amount\n', { headers: CSV }), /has no rows; refusing/],
    ['a missing column', paymentsUrl(2026), () => new Response('Name,Amount\nX,1\n', { headers: CSV }), /has no Payee column/],
    ['a bad amount', paymentsUrl(2026), () => new Response('Payee,Payment Amount\nX,abc\n', { headers: CSV }), /is not a number: "abc"/],
    ['a blank payee', paymentsUrl(2026), () => new Response('Payee,Payment Amount\n ,1\n', { headers: CSV }), /has no payee/],
    ['a blank amount', paymentsUrl(2026), () => new Response('Payee,Payment Amount\nX INC,\n', { headers: CSV }), /X INC has no amount/],
    ['a row cut short', paymentsUrl(2026), () => new Response('Payee,Payment Amount\nX INC\n', { headers: CSV }), /X INC has no amount/],
    [
      'a body with no content type',
      paymentsUrl(2026),
      () => new Response(new TextEncoder().encode('x')),
      /2026 payments export answered no content type instead of CSV/,
    ],
    [
      'a bad contract date',
      contractsUrl(),
      () => new Response(FIXTURE.contractsCsv.replace('2026-07-01 00:00:00', '07/01/2026'), { headers: CSV }),
      /Start Date is not YYYY-MM-DD HH:MM:SS: "07\/01\/2026"/,
    ],
    [
      'a contract listed twice with different values',
      contractsUrl(),
      () => new Response(FIXTURE.contractsCsv.replace('0000900002,', '0000900001,'), { headers: CSV }),
      /Contract Id 0000900001 appears twice with different values/,
    ],
  ])('fails loudly on %s', async (_, url, response, error) => {
    const source = fakeSource();
    source.responses.set(url, response());
    await expect(ingestMmbTransparency(context(createTestDb(), source.fetch, NOW))).rejects.toThrow(error);
  });
});
