import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  bloomingtonPermits,
  ingestBloomingtonPermits,
  REPORTS_URL,
  reportLinks,
  reportMonth,
  type SheetRecord,
  sheetRecords,
  toPermit,
} from '../src/ingest/bloomington-permits.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { type Skips, tooManySkipped } from '../src/ingest/skips.js';
import type { IngestContext } from '../src/ingest/source.js';
import { readFirstSheet } from '../src/ingest/xlsx.js';
import { createTestDb } from './d1.js';
import { buildXlsx } from './xlsx-file.js';

type Row = Record<string, string>;
const FIXTURE: { reportsPage: { url: string; links: string[] }; sheet: { url: string; rows: Row[] } } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'bloomington-permits.json'), 'utf8'),
);
const NOW = '2026-12-06T15:00:00Z';
const LATER = '2026-12-07T15:00:00Z';
const SITE = 'https://www.bloomingtonmn.gov';
const [JAN_2099, DEC_2098, MAR_2098] = FIXTURE.reportsPage.links.map((link) => `${SITE}${link}`);
const HEADER = FIXTURE.sheet.rows[0];
const LAST_MODIFIED = 'Mon, 02 Feb 2099 14:30:00 GMT';

function cells(rows: Row[]): Row {
  return Object.assign(
    {},
    ...rows.map((row, i) => Object.fromEntries(Object.entries(row).map(([col, value]) => [`${col}${i + 1}`, value]))),
  );
}

const sheet = (rows: Row[]) => buildXlsx(cells([HEADER, ...rows]));

function page(links: string[]): string {
  return `<html><body><ul>${links.map((link) => `<li><a href="${link}">Report</a></li>`).join('')}</ul></body></html>`;
}

async function fakeSite() {
  const site = {
    html: page(FIXTURE.reportsPage.links),
    pageStatus: 200,
    files: {
      [JAN_2099]: await buildXlsx(cells(FIXTURE.sheet.rows)),
      [DEC_2098]: await sheet([{ A: 'PRBD209800010', B: '72660', C: 'Sample Bank', D: '10 SAMPLE CT, BLOOMINGTON, MN 55400', G: '90000' }]),
      [MAR_2098]: await sheet([{ A: 'PRBD209800001', B: '72380', D: '1 TEST LN, BLOOMINGTON, MN 55400' }]),
    } as Record<string, Uint8Array<ArrayBuffer>>,
    modified: { [JAN_2099]: LAST_MODIFIED } as Record<string, string>,
    requests: [] as string[],
  };
  const fetch: SourceFetch = async (url) => {
    site.requests.push(url);
    if (url === REPORTS_URL) return new Response(site.html, { status: site.pageStatus });
    const file = site.files[url];
    if (file === undefined) return new Response('missing', { status: 404 });
    const modified = site.modified[url];
    return new Response(file, { headers: modified === undefined ? {} : { 'last-modified': modified } });
  };
  return Object.assign(site, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, now: string, cursor: string | null, queriesLeft = 900): IngestContext {
  return { db, fetch, now, cursor, firstLoad: cursor === null, budget: { deadline: Date.now() + 60_000, queriesLeft } };
}

async function rows<T = Record<string, unknown>>(db: D1Database, sql: string): Promise<T[]> {
  return (await db.prepare(sql).all<T>()).results;
}

function record(overrides: Partial<SheetRecord> = {}): SheetRecord {
  return {
    id: 'PRBD209900001',
    issued: '72686',
    tenant: ' Example  Coffee Co ',
    location: '100 EXAMPLE BLVD, BLOOMINGTON, MN 55400',
    description: 'Interior tenant improvement\nfor a coffee shop',
    valuation: '350123.455',
    ...overrides,
  };
}

describe('bloomington-permits', () => {
  it('runs daily', () => {
    expect(bloomingtonPermits).toMatchObject({ id: 'bloomington-permits', intervalHours: 24 });
  });

  it('maps a spreadsheet row to the permits columns and its tenant', () => {
    expect(toPermit(record())).toEqual({
      row: {
        permit_number: 'PRBD209900001',
        agency_id: 'city-bloomington',
        city_name: 'Bloomington',
        county_fips: '27053',
        permit_type: 'Building',
        description: 'Interior tenant improvement for a coffee shop',
        status: 'issued',
        issued_on: '2099-01-01',
        address: '100 EXAMPLE BLVD, BLOOMINGTON, MN 55400',
        address_norm: '100 EXAMPLE BLVD|BLOOMINGTON',
        valuation_cents: 35012346,
        valuation_kind: 'city',
      },
      tenant: 'Example Coffee Co',
    });
  });

  it('reads missing values and odd addresses, and fails on bad numbers', () => {
    const map = (overrides: Partial<SheetRecord>) => toPermit(record(overrides));
    expect(map({ issued: '', valuation: ' ', tenant: '', description: '' })).toMatchObject({
      row: { issued_on: null, valuation_cents: null, valuation_kind: null, description: null },
      tenant: null,
    });
    const norm = (location: string) => map({ location }).row.address_norm;
    expect(norm('8100 PENN AVE S, STE 100, BLOOMINGTON, MN 55431')).toBe('8100 PENN AVE S|BLOOMINGTON');
    expect(norm('EXAMPLE BLVD, BLOOMINGTON, MN 55400')).toBeNull();
    expect(norm('100 EXAMPLE BLVD')).toBeNull();
    expect(map({ location: ' ' }).row).toMatchObject({ address: null, address_norm: null });
    expect(() => map({ id: ' ' })).toThrow('bloomington-permits: a permit has no Permit Number');
    expect(() => map({ issued: '1/2/2099' })).toThrow('bloomington-permits: PRBD209900001 has a non-numeric issued "1/2/2099"');
    expect(() => map({ valuation: '$5' })).toThrow('bloomington-permits: PRBD209900001 has a non-numeric valuation "$5"');
  });

  it('finds columns by header text, with or without column H, and skips rows with no Permit Number', async () => {
    const records = sheetRecords(await readFirstSheet(await buildXlsx(cells(FIXTURE.sheet.rows))), 'jan');
    expect(records.map((r) => r.id)).toEqual(['PRBD209900001', 'PRBD209900002', 'PRBD209900003']);
    expect(records[1]).toEqual({
      id: 'PRBD209900002',
      issued: '72695',
      tenant: '',
      location: '200 SAMPLE AVE S, BLOOMINGTON, MN 55400',
      description: 'Build new single-family home.',
      valuation: '350123.45',
    });
    const { H: _, ...older } = HEADER;
    const rows2021 = await readFirstSheet(await buildXlsx(cells([older, { A: 'PRBD202100001', B: '44200' }, { E: 'no permit' }])));
    expect(sheetRecords(rows2021, 'old')).toEqual([
      { id: 'PRBD202100001', issued: '44200', tenant: '', location: '', description: '', valuation: '' },
    ]);
    expect(() => sheetRecords([], 'empty.xlsx')).toThrow('bloomington-permits: empty.xlsx has no "Permit Number" column');
    expect(() => sheetRecords([['Permit Number', 'Date Issued']], 'odd.xlsx')).toThrow(
      'bloomington-permits: odd.xlsx has no "Tenant Name" column',
    );
  });

  it('takes the report month from the file name', () => {
    expect(reportMonth(JAN_2099)).toBe('2099-01');
    expect(reportMonth(MAR_2098)).toBe('2098-03');
    expect(reportMonth(`${SITE}/sites/default/files/2021-08/Building%20Permits%20Issued%20July%202021.xlsx`)).toBe('2021-07');
    expect(reportMonth(`${SITE}/sites/default/files/October%201%20run%20of%20January%202021%20(5).xlsx`)).toBe('2021-01');
    expect(reportMonth(`${SITE}/sites/default/files/permits.xlsx`)).toBe('');
  });

  it('collects each linked xlsx once as an absolute URL', () => {
    const html = page(['/sites/default/files/a.xlsx', '/sites/default/files/a.xlsx', '/sites/default/files/report.pdf']);
    expect(reportLinks(html)).toEqual([{ url: `${SITE}/sites/default/files/a.xlsx`, month: '' }]);
    expect(reportLinks('<a href="/files/June-2030.XLSX">x</a>')).toEqual([{ url: `${SITE}/files/June-2030.XLSX`, month: '2030-06' }]);
  });

  it('loads each linked spreadsheet, oldest month first, with tenant contacts', async () => {
    const db = createTestDb();
    const site = await fakeSite();
    const result = await ingestBloomingtonPermits(context(db, site.fetch, NOW, null));
    expect(result).toMatchObject({ done: true, rowsChanged: 5 });
    expect(JSON.parse(result.cursor as string)).toEqual({ loaded: [MAR_2098, DEC_2098, JAN_2099] });
    expect(site.requests).toEqual([REPORTS_URL, MAR_2098, DEC_2098, JAN_2099]);
    expect(
      await rows(
        db,
        'SELECT permit_number, issued_on, source_as_of, address_norm, valuation_cents, valuation_kind FROM permits ORDER BY permit_number',
      ),
    ).toEqual([
      {
        permit_number: 'PRBD209800001',
        issued_on: '2098-03-01',
        source_as_of: null,
        address_norm: '1 TEST LN|BLOOMINGTON',
        valuation_cents: null,
        valuation_kind: null,
      },
      {
        permit_number: 'PRBD209800010',
        issued_on: '2098-12-06',
        source_as_of: null,
        address_norm: '10 SAMPLE CT|BLOOMINGTON',
        valuation_cents: 9000000,
        valuation_kind: 'city',
      },
      {
        permit_number: 'PRBD209900001',
        issued_on: '2099-01-01',
        source_as_of: '2099-02-02T14:30:00Z',
        address_norm: '100 EXAMPLE BLVD|BLOOMINGTON',
        valuation_cents: 2500000,
        valuation_kind: 'city',
      },
      {
        permit_number: 'PRBD209900002',
        issued_on: '2099-01-10',
        source_as_of: '2099-02-02T14:30:00Z',
        address_norm: '200 SAMPLE AVE S|BLOOMINGTON',
        valuation_cents: 35012345,
        valuation_kind: 'city',
      },
      {
        permit_number: 'PRBD209900003',
        issued_on: '2099-01-15',
        source_as_of: '2099-02-02T14:30:00Z',
        address_norm: '300 TEST RD|BLOOMINGTON',
        valuation_cents: 800000,
        valuation_kind: 'city',
      },
    ]);
    expect(
      await rows(
        db,
        `SELECT p.permit_number, c.source_id, c.role, c.role_raw, c.name, c.name_norm FROM permit_contacts c
         JOIN permits p ON p.id = c.permit_id ORDER BY p.permit_number`,
      ),
    ).toEqual([
      {
        permit_number: 'PRBD209800010',
        source_id: 'bloomington-permits',
        role: 'tenant',
        role_raw: 'Tenant Name',
        name: 'Sample Bank',
        name_norm: 'SAMPLE BANK',
      },
      {
        permit_number: 'PRBD209900001',
        source_id: 'bloomington-permits',
        role: 'tenant',
        role_raw: 'Tenant Name',
        name: 'Example Coffee Co',
        name_norm: 'EXAMPLE COFFEE',
      },
    ]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM people_index')).toEqual([{ n: 0 }]);
  });

  it('skips loaded files, loads new links, and updates a permit a later file lists again', async () => {
    const db = createTestDb();
    const site = await fakeSite();
    const first = await ingestBloomingtonPermits(context(db, site.fetch, NOW, null));
    site.requests.length = 0;
    const again = await ingestBloomingtonPermits(context(db, site.fetch, LATER, first.cursor));
    expect(again).toEqual({ done: true, cursor: first.cursor, rowsChanged: 0 });
    expect(site.requests).toEqual([REPORTS_URL]);

    const feb = `${SITE}/sites/default/files/2099-03/Building-Permits-Issued-February-2099.xlsx`;
    site.files[feb] = await sheet([
      { A: 'PRBD209900001', B: '72686', C: 'Example Tea Co', D: '100 EXAMPLE BLVD, BLOOMINGTON, MN 55400', G: '30000' },
      { A: 'PRBD209900004', B: '72720', D: '400 SAMPLE AVE S, BLOOMINGTON, MN 55400', G: '1000' },
    ]);
    site.html = page([...FIXTURE.reportsPage.links, '/sites/default/files/2099-03/Building-Permits-Issued-February-2099.xlsx']);
    site.requests.length = 0;
    const next = await ingestBloomingtonPermits(context(db, site.fetch, LATER, again.cursor));
    expect(next).toMatchObject({ done: true, rowsChanged: 2 });
    expect(JSON.parse(next.cursor as string).loaded).toEqual([MAR_2098, DEC_2098, JAN_2099, feb]);
    expect(site.requests).toEqual([REPORTS_URL, feb]);
    expect(
      await rows(
        db,
        "SELECT permit_number, first_seen_at, changed_at, valuation_cents FROM permits WHERE permit_number LIKE 'PRBD2099%' ORDER BY permit_number",
      ),
    ).toEqual([
      { permit_number: 'PRBD209900001', first_seen_at: NOW, changed_at: LATER, valuation_cents: 3000000 },
      { permit_number: 'PRBD209900002', first_seen_at: NOW, changed_at: NOW, valuation_cents: 35012345 },
      { permit_number: 'PRBD209900003', first_seen_at: NOW, changed_at: NOW, valuation_cents: 800000 },
      { permit_number: 'PRBD209900004', first_seen_at: LATER, changed_at: LATER, valuation_cents: 100000 },
    ]);
    expect(
      await rows(db, "SELECT c.name FROM permit_contacts c JOIN permits p ON p.id = c.permit_id WHERE p.permit_number = 'PRBD209900001'"),
    ).toEqual([{ name: 'Example Tea Co' }]);
  });

  it('pauses mid-file when the budget runs out and resumes from the saved row', async () => {
    const db = createTestDb();
    const site = await fakeSite();
    site.html = page([FIXTURE.reportsPage.links[0]]);
    site.files[JAN_2099] = await sheet(
      Array.from({ length: 150 }, (_, i) => ({ A: `PRBD2099${String(1000 + i).padStart(5, '0')}`, B: '72686' })),
    );
    const first = await ingestBloomingtonPermits(context(db, site.fetch, NOW, null, 1));
    expect(first).toMatchObject({ done: false, rowsChanged: 100 });
    expect(JSON.parse(first.cursor as string)).toMatchObject({ loaded: [], pending: { row: 100 } });
    site.requests.length = 0;
    const second = await ingestBloomingtonPermits(context(db, site.fetch, NOW, first.cursor));
    expect(second).toMatchObject({ done: true, rowsChanged: 50 });
    expect(site.requests).toEqual([JAN_2099]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM permits')).toEqual([{ n: 150 }]);
  });

  it("counts a resumed file's unreadable rows only on its first read", async () => {
    const db = createTestDb();
    const site = await fakeSite();
    site.html = page([FIXTURE.reportsPage.links[0]]);
    site.files[JAN_2099] = await sheet([
      { A: 'PRBD2099BAD', B: 'not a number' },
      ...Array.from({ length: 150 }, (_, i) => ({ A: `PRBD2099${String(1000 + i).padStart(5, '0')}`, B: '72686' })),
    ]);
    const firstRun = context(db, site.fetch, NOW, null, 1);
    const first = await ingestBloomingtonPermits(firstRun);
    expect(firstRun.skips).toMatchObject({ skipped: 1 });
    const secondRun = context(db, site.fetch, NOW, first.cursor);
    expect(await ingestBloomingtonPermits(secondRun)).toMatchObject({ done: true, rowsChanged: 50 });
    expect(secondRun.skips?.skipped ?? 0).toBe(0);
  });

  it('pauses before the next file when the budget is spent, with same-month files in URL order', async () => {
    const site = await fakeSite();
    site.html = page(['/files/z.xlsx', '/files/a.xlsx', ...FIXTURE.reportsPage.links]);
    const result = await ingestBloomingtonPermits(context(createTestDb(), site.fetch, NOW, null, 0));
    expect(result).toMatchObject({ done: false, rowsChanged: 0 });
    expect(JSON.parse(result.cursor as string).pending.queue.map((file: { url: string }) => file.url)).toEqual([
      `${SITE}/files/a.xlsx`,
      `${SITE}/files/z.xlsx`,
      MAR_2098,
      DEC_2098,
      JAN_2099,
    ]);
    expect(site.requests).toEqual([REPORTS_URL]);
  });

  it('fails clearly when the page or a file cannot be read', async () => {
    const run = async (setup: (site: Awaited<ReturnType<typeof fakeSite>>) => void) => {
      const site = await fakeSite();
      setup(site);
      return ingestBloomingtonPermits(context(createTestDb(), site.fetch, NOW, null));
    };
    await expect(run((site) => (site.pageStatus = 503))).rejects.toThrow('bloomington-permits: the reports page answered HTTP 503');
    await expect(run((site) => (site.html = page(['/report.pdf'])))).rejects.toThrow(
      'bloomington-permits: the reports page links no .xlsx files',
    );
    await expect(run((site) => delete site.files[DEC_2098])).rejects.toThrow(`bloomington-permits: ${DEC_2098} answered HTTP 404`);
  });

  it('finds the header below an empty first row, as the re-run reports have it', async () => {
    // The first rows of "October 1 run of January 2021 Building Permits Issued January 2021 (5).xlsx", which failed the live run.
    const header = {
      A: 'Permit Number',
      B: 'Date Issued',
      C: 'Tenant Name',
      D: 'Location',
      E: 'Description',
      F: 'Applicant Valuation',
      G: 'Total Valuation',
    };
    const first = {
      A: 'PRBD201912727',
      B: '44218',
      C: 'Feldmann Imports',
      D: '4901 AMERICAN BLVD W, BLOOMINGTON, MN 55437',
      E: 'DEMOLISH THE EXISTING SHOWROOM AND OFFICE MEZZANINE AREAS.',
      F: '3000000',
      G: '3000000',
    };
    const site = await fakeSite();
    site.files[DEC_2098] = await buildXlsx(cells([{}, header, first]));
    const db = createTestDb();
    const ctx = context(db, site.fetch, NOW, null);
    expect(await ingestBloomingtonPermits(ctx)).toMatchObject({ done: true });
    expect(await rows(db, "SELECT issued_on, valuation_cents FROM permits WHERE permit_number = 'PRBD201912727'")).toEqual([
      { issued_on: '2021-01-22', valuation_cents: 300000000 },
    ]);
    expect(ctx.skips).toMatchObject({ skipped: 0 });
  });

  it('skips and counts a file it cannot read, loads the others, and tries it again on the next pass', async () => {
    const site = await fakeSite();
    const good = site.files[DEC_2098];
    site.files[DEC_2098] = await buildXlsx(
      cells([
        { A: 'Permit Number', B: 'Issued On' },
        { A: 'PRBD209800010', B: '72660' },
      ]),
    );
    const db = createTestDb();
    const ctx = context(db, site.fetch, NOW, null);
    const result = await ingestBloomingtonPermits(ctx);
    expect(result).toMatchObject({ done: true });
    expect(JSON.parse(result.cursor as string).loaded).toEqual([MAR_2098, JAN_2099]);
    expect(ctx.skips).toMatchObject({ skipped: 1, first: `bloomington-permits: ${DEC_2098} has no "Date Issued" column` });
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM permits')).toEqual([{ n: 4 }]);

    site.requests.length = 0;
    const again = context(db, site.fetch, LATER, result.cursor);
    expect(JSON.parse((await ingestBloomingtonPermits(again)).cursor as string).loaded).toEqual([MAR_2098, JAN_2099]);
    expect(site.requests).toEqual([REPORTS_URL, DEC_2098]);
    expect(again.skips).toMatchObject({ skipped: 1, first: `bloomington-permits: ${DEC_2098} has no "Date Issued" column` });
    expect(tooManySkipped(again.skips as Skips)).toBe(false);

    site.files[DEC_2098] = good;
    const fixed = await ingestBloomingtonPermits(context(db, site.fetch, LATER, result.cursor));
    expect(JSON.parse(fixed.cursor as string).loaded).toEqual([MAR_2098, JAN_2099, DEC_2098]);
  });

  it('counts a newly unreadable file in full, however many files loaded before, so a changed layout fails the run', async () => {
    const site = await fakeSite();
    site.files[DEC_2098] = await buildXlsx(cells([{ A: 'Permit Number', B: 'Issued On' }]));
    const ctx = context(createTestDb(), site.fetch, LATER, JSON.stringify({ loaded: [MAR_2098, JAN_2099] }));
    const result = await ingestBloomingtonPermits(ctx);
    expect(ctx.skips).toMatchObject({ checked: 1, skipped: 1 });
    expect(tooManySkipped(ctx.skips as Skips)).toBe(true);
    expect(JSON.parse(result.cursor as string)).toEqual({ loaded: [MAR_2098, JAN_2099], skipped: [DEC_2098] });
  });

  it("never lets a file read late overwrite a newer file's permit or its tenants", async () => {
    const site = await fakeSite();
    site.files[DEC_2098] = await buildXlsx(cells([{ A: 'Permit Number', B: 'Issued On' }]));
    site.modified[DEC_2098] = 'Tue, 05 Jan 2099 10:00:00 GMT';
    site.files[JAN_2099] = await sheet([
      { A: 'PRBD209800010', B: '72660', C: 'Jan Bank', D: '10 SAMPLE CT, BLOOMINGTON, MN 55400', G: '95000' },
      { A: 'PRBD209800011', B: '72661', D: '11 SAMPLE CT, BLOOMINGTON, MN 55400', G: '1000' },
    ]);
    const db = createTestDb();
    const first = await ingestBloomingtonPermits(context(db, site.fetch, NOW, null));
    expect(JSON.parse(first.cursor as string).loaded).toEqual([MAR_2098, JAN_2099]);

    site.files[DEC_2098] = await sheet([
      { A: 'PRBD209800010', B: '72660', C: 'Sample Bank', D: '10 SAMPLE CT, BLOOMINGTON, MN 55400', G: '90000' },
      { A: 'PRBD209800011', B: '72661', C: 'Dec Cafe', D: '11 SAMPLE CT, BLOOMINGTON, MN 55400', G: '500' },
      { A: 'PRBD209800012', B: '72662', C: 'Dec Only', D: '12 SAMPLE CT, BLOOMINGTON, MN 55400', G: '700' },
    ]);
    const late = await ingestBloomingtonPermits(context(db, site.fetch, LATER, first.cursor));
    expect(late).toMatchObject({ done: true, rowsChanged: 1 });
    expect(JSON.parse(late.cursor as string)).toEqual({ loaded: [MAR_2098, JAN_2099, DEC_2098] });
    expect(
      await rows(
        db,
        "SELECT permit_number, valuation_cents, source_as_of, changed_at FROM permits WHERE permit_number LIKE 'PRBD20980001%' ORDER BY 1",
      ),
    ).toEqual([
      { permit_number: 'PRBD209800010', valuation_cents: 9_500_000, source_as_of: '2099-02-02T14:30:00Z', changed_at: NOW },
      { permit_number: 'PRBD209800011', valuation_cents: 100_000, source_as_of: '2099-02-02T14:30:00Z', changed_at: NOW },
      { permit_number: 'PRBD209800012', valuation_cents: 70_000, source_as_of: '2099-01-05T10:00:00Z', changed_at: LATER },
    ]);
    expect(await rows(db, 'SELECT p.permit_number, c.name FROM permit_contacts c JOIN permits p ON p.id = c.permit_id ORDER BY 1')).toEqual(
      [
        { permit_number: 'PRBD209800010', name: 'Jan Bank' },
        { permit_number: 'PRBD209800012', name: 'Dec Only' },
      ],
    );
  });

  it('skips and counts a row it cannot read, loading the rest of its file', async () => {
    const site = await fakeSite();
    site.files[DEC_2098] = await sheet([
      { A: 'PRBD209800010', B: '72660', D: '10 SAMPLE CT, BLOOMINGTON, MN 55400' },
      { A: 'PRBD209800011', B: '72661', G: '$5' },
      { A: 'PRBD209800012', B: '72662' },
    ]);
    const ctx = context(createTestDb(), site.fetch, NOW, null);
    await ingestBloomingtonPermits(ctx);
    expect(ctx.skips).toMatchObject({ skipped: 1, first: 'bloomington-permits: PRBD209800011 has a non-numeric valuation "$5"' });
  });
});
