import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BASE_URL, DLI_FILES, dliLicenses, ingestDliLicenses } from '../src/ingest/dli-licenses.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

const FIXTURE: Record<string, string> = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'dli-licenses.json'), 'utf8'));
const FILES = Object.keys(FIXTURE);
const HEADER = FIXTURE[FILES[0]].split('\n')[0];
const LAST_MODIFIED = 'Sat, 05 Dec 2026 10:32:00 GMT';

interface FakeSource {
  files: Record<string, string>;
  version: string;
  requests: { file: string; ifNoneMatch: string | null }[];
}

function fakeSource(files: Record<string, string> = { ...FIXTURE }): FakeSource & { fetch: SourceFetch } {
  const source: FakeSource = { files, version: 'v1', requests: [] };
  const fetch: SourceFetch = async (url, init) => {
    const file = url.slice(BASE_URL.length);
    const ifNoneMatch = new Headers(init?.headers).get('If-None-Match');
    source.requests.push({ file, ifNoneMatch });
    if (!(file in source.files)) return new Response('missing', { status: 404 });
    const etag = `"${file}-${source.version}"`;
    if (ifNoneMatch === etag) return new Response(null, { status: 304 });
    return new Response(source.files[file], { headers: { ETag: etag, 'Last-Modified': LAST_MODIFIED } });
  };
  return Object.assign(source, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, now: string, cursor: string | null, firstLoad: boolean, queries = 900): IngestContext {
  return { db, fetch, now, cursor, firstLoad, budget: { deadline: Date.now() + 60_000, queriesLeft: queries } };
}

async function rows<T = Record<string, unknown>>(db: D1Database, sql: string): Promise<T[]> {
  return (await db.prepare(sql).all<T>()).results;
}

const row = (fields: string[]) => fields.map((field) => `"${field}"`).join(',');
const license = (number: string, overrides: Partial<Record<'kind' | 'name' | 'dba' | 'status' | 'exp' | 'enf', string>> = {}) =>
  row([
    overrides.kind ?? 'Business',
    'Residential Contractors',
    'Residential Building Contractor',
    overrides.name ?? `BUILDER ${number} LLC`,
    overrides.dba ?? '',
    '1 FAKE ST',
    '',
    'Sampleton',
    'MN',
    '55400',
    '',
    '',
    number,
    overrides.status ?? 'Issued',
    '01/15/2015',
    overrides.exp ?? '03/31/2027',
    overrides.enf ?? '0',
    '',
  ]);
const csv = (...lines: string[]) => `${[HEADER, ...lines].join('\n')}\n`;

describe('dli-licenses', () => {
  it('lists the 12 per-trade CSVs and runs daily', () => {
    expect(DLI_FILES).toHaveLength(12);
    expect(FILES.every((file) => DLI_FILES.includes(file))).toBe(true);
    expect(dliLicenses).toMatchObject({ id: 'dli-licenses', intervalHours: 24 });
  });

  it('loads every fixture row, normalized, with provenance and names, and writes no events on the first load', async () => {
    const db = createTestDb();
    const source = fakeSource();
    const result = await ingestDliLicenses(context(db, source.fetch, '2026-12-06T15:00:00Z', null, true), FILES);
    expect(result.done).toBe(true);
    expect(result.rowsChanged).toBe(4);
    expect(JSON.parse(result.cursor as string)).toEqual({ etags: Object.fromEntries(FILES.map((f) => [f, `"${f}-v1"`])) });
    const [builder] = await rows(db, "SELECT * FROM licenses WHERE license_number = 'BC000001'");
    expect(builder).toMatchObject({
      source_id: 'dli-licenses',
      source_record_id: 'BC000001',
      fetched_at: '2026-12-06T15:00:00Z',
      source_as_of: '2026-12-05T10:32:00Z',
      first_seen_at: '2026-12-06T15:00:00Z',
      changed_at: '2026-12-06T15:00:00Z',
      removed_at: null,
      holder_kind: 'business',
      license_type: 'Residential Contractors',
      license_subtype: 'Residential Building Contractor',
      name: 'EXAMPLE BUILDERS LLC',
      dba_name: 'EXAMPLE HOMES',
      name_norm: 'EXAMPLE BUILDERS',
      dba_name_norm: 'EXAMPLE HOMES',
      address: '1 FAKE ST, SUITE 2',
      city: 'Sampleton',
      phone: '6510000000',
      email: 'info@example.com',
      status: 'issued',
      status_raw: 'Issued',
      original_date: '2015-01-15',
      expires_on: '2027-03-31',
      enforcement_action: 1,
      renewal_in_progress: 0,
    });
    expect(builder.content_hash).toMatch(/^[0-9a-f]{16}$/);
    expect(
      await rows(db, 'SELECT license_number, status, holder_kind, city, renewal_in_progress FROM licenses ORDER BY license_number'),
    ).toEqual([
      { license_number: 'AM000003', status: 'issued', holder_kind: 'person', city: 'Sampleton', renewal_in_progress: 1 },
      { license_number: 'BC000001', status: 'issued', holder_kind: 'business', city: 'Sampleton', renewal_in_progress: 0 },
      { license_number: 'IR000004', status: 'revoked', holder_kind: 'business', city: 'Sampleton', renewal_in_progress: 0 },
      { license_number: 'QB000002', status: 'expired', holder_kind: 'person', city: 'Placeville', renewal_in_progress: 0 },
    ]);
    expect(await rows(db, 'SELECT name, name_norm, entity_kind, role, shared_key, source_as_of FROM people_index ORDER BY id')).toEqual([
      {
        name: 'EXAMPLE BUILDERS LLC',
        name_norm: 'EXAMPLE BUILDERS',
        entity_kind: 'business',
        role: 'license_holder',
        shared_key: 'BC000001',
        source_as_of: '2026-12-05T10:32:00Z',
      },
      {
        name: 'EXAMPLE HOMES',
        name_norm: 'EXAMPLE HOMES',
        entity_kind: 'business',
        role: 'license_dba',
        shared_key: 'BC000001',
        source_as_of: '2026-12-05T10:32:00Z',
      },
      {
        name: 'JANE Q SAMPLE',
        name_norm: 'JANE Q SAMPLE',
        entity_kind: 'person',
        role: 'license_holder',
        shared_key: 'QB000002',
        source_as_of: '2026-12-05T10:32:00Z',
      },
      {
        name: 'JOHN Q SAMPLE',
        name_norm: 'JOHN Q SAMPLE',
        entity_kind: 'person',
        role: 'license_holder',
        shared_key: 'AM000003',
        source_as_of: '2026-12-05T10:32:00Z',
      },
      {
        name: 'TEST CONSTRUCTION INC',
        name_norm: 'TEST CONSTRUCTION',
        entity_kind: 'business',
        role: 'license_holder',
        shared_key: 'IR000004',
        source_as_of: '2026-12-05T10:32:00Z',
      },
    ]);
    expect(await rows(db, 'SELECT * FROM license_events')).toEqual([]);
  });

  it('changes nothing but fetched_at when an unchanged export is read again', async () => {
    const db = createTestDb();
    const source = fakeSource();
    await ingestDliLicenses(context(db, source.fetch, '2026-12-06T15:00:00Z', null, true), FILES);
    source.version = 'v2';
    const result = await ingestDliLicenses(context(db, source.fetch, '2026-12-07T15:00:00Z', null, false), FILES);
    expect(result).toMatchObject({ done: true, rowsChanged: 0 });
    expect(await rows(db, 'SELECT DISTINCT changed_at, fetched_at, removed_at FROM licenses')).toEqual([
      { changed_at: '2026-12-06T15:00:00Z', fetched_at: '2026-12-07T15:00:00Z', removed_at: null },
    ]);
    expect(await rows(db, 'SELECT * FROM license_events')).toEqual([]);
    expect(await rows(db, 'SELECT DISTINCT first_seen_at FROM people_index')).toEqual([{ first_seen_at: '2026-12-06T15:00:00Z' }]);
  });

  it('skips files whose ETag is unchanged and then marks nothing removed', async () => {
    const db = createTestDb();
    const source = fakeSource();
    const first = await ingestDliLicenses(context(db, source.fetch, '2026-12-06T15:00:00Z', null, true), FILES);
    source.requests = [];
    const result = await ingestDliLicenses(context(db, source.fetch, '2026-12-07T15:00:00Z', first.cursor, false), FILES);
    expect(result).toEqual({ done: true, cursor: first.cursor, rowsChanged: 0 });
    expect(source.requests.map((request) => request.ifNoneMatch)).toEqual(FILES.map((file) => `"${file}-v1"`));
    expect(await rows(db, 'SELECT DISTINCT fetched_at, removed_at FROM licenses')).toEqual([
      { fetched_at: '2026-12-06T15:00:00Z', removed_at: null },
    ]);
  });

  it('records added, changed and removed licenses as events and rewrites their names', async () => {
    const db = createTestDb();
    const files = { a: csv(license('BC1'), license('BC2'), license('BC3'), license('BC4')) };
    const source = fakeSource(files);
    await ingestDliLicenses(context(db, source.fetch, '2026-12-06T15:00:00Z', null, true), ['a']);
    files.a = csv(
      license('BC1', { status: 'Voluntary Termination', name: 'RENAMED LLC' }),
      license('BC2', { exp: '03/31/2029', dba: 'NEW DBA' }),
      license('BC3', { enf: '1', status: 'SUSPENDED' }),
      license('BC5', { kind: 'Personal', name: 'NEW PERSON', status: 'LICENSED' }),
    );
    source.version = 'v2';
    const result = await ingestDliLicenses(context(db, source.fetch, '2026-12-07T15:00:00Z', null, false), ['a']);
    expect(result.rowsChanged).toBe(5);
    expect(await rows(db, 'SELECT license_number, event, old_value, new_value, observed_at FROM license_events ORDER BY id')).toEqual([
      { license_number: 'BC1', event: 'status_changed', old_value: 'issued', new_value: 'terminated', observed_at: '2026-12-07T15:00:00Z' },
      {
        license_number: 'BC2',
        event: 'expiry_changed',
        old_value: '2027-03-31',
        new_value: '2029-03-31',
        observed_at: '2026-12-07T15:00:00Z',
      },
      { license_number: 'BC3', event: 'status_changed', old_value: 'issued', new_value: 'suspended', observed_at: '2026-12-07T15:00:00Z' },
      { license_number: 'BC3', event: 'enforcement_flagged', old_value: '0', new_value: '1', observed_at: '2026-12-07T15:00:00Z' },
      { license_number: 'BC5', event: 'added', old_value: null, new_value: 'issued', observed_at: '2026-12-07T15:00:00Z' },
      { license_number: 'BC4', event: 'removed', old_value: 'issued', new_value: null, observed_at: '2026-12-07T15:00:00Z' },
    ]);
    expect(await rows(db, 'SELECT license_number, changed_at, removed_at FROM licenses ORDER BY license_number')).toEqual([
      { license_number: 'BC1', changed_at: '2026-12-07T15:00:00Z', removed_at: null },
      { license_number: 'BC2', changed_at: '2026-12-07T15:00:00Z', removed_at: null },
      { license_number: 'BC3', changed_at: '2026-12-07T15:00:00Z', removed_at: null },
      { license_number: 'BC4', changed_at: '2026-12-06T15:00:00Z', removed_at: '2026-12-07T15:00:00Z' },
      { license_number: 'BC5', changed_at: '2026-12-07T15:00:00Z', removed_at: null },
    ]);
    expect(await rows(db, 'SELECT shared_key, role, name, entity_kind, removed_at FROM people_index ORDER BY shared_key, role')).toEqual([
      { shared_key: 'BC1', role: 'license_holder', name: 'RENAMED LLC', entity_kind: 'business', removed_at: null },
      { shared_key: 'BC2', role: 'license_dba', name: 'NEW DBA', entity_kind: 'business', removed_at: null },
      { shared_key: 'BC2', role: 'license_holder', name: 'BUILDER BC2 LLC', entity_kind: 'business', removed_at: null },
      { shared_key: 'BC3', role: 'license_holder', name: 'BUILDER BC3 LLC', entity_kind: 'business', removed_at: null },
      { shared_key: 'BC4', role: 'license_holder', name: 'BUILDER BC4 LLC', entity_kind: 'business', removed_at: '2026-12-07T15:00:00Z' },
      { shared_key: 'BC5', role: 'license_holder', name: 'NEW PERSON', entity_kind: 'person', removed_at: null },
    ]);

    files.a = csv(license('BC4'));
    source.version = 'v3';
    await ingestDliLicenses(context(db, source.fetch, '2026-12-08T15:00:00Z', null, false), ['a']);
    expect(await rows(db, "SELECT removed_at FROM licenses WHERE license_number = 'BC4'")).toEqual([{ removed_at: null }]);
    expect(await rows(db, "SELECT removed_at FROM people_index WHERE shared_key = 'BC4'")).toEqual([{ removed_at: null }]);
  });

  it('keeps changed_at when the first rewrite after the normalization rules changed differs only in its norms', async () => {
    const db = createTestDb();
    const files = { a: csv(license('BC1', { name: 'SNELLING CO, THE' }), license('BC2')) };
    const source = fakeSource(files);
    await ingestDliLicenses(context(db, source.fetch, '2026-12-06T15:00:00Z', null, true), ['a']);
    // As stored by the old rules: the old norm, and a hash that covered it.
    await db.exec(`UPDATE licenses SET name_norm = 'SNELLING CO THE', content_hash = 'old-rules-hash' WHERE license_number = 'BC1';
      UPDATE licenses SET content_hash = 'old-rules-hash' WHERE license_number = 'BC2';
      UPDATE normalize_state SET rules_changed_at = '2026-12-07T02:00:00Z', finished_at = NULL`);
    files.a = csv(license('BC1', { name: 'SNELLING CO, THE' }), license('BC2', { status: 'SUSPENDED' }));
    source.version = 'v2';
    await ingestDliLicenses(context(db, source.fetch, '2026-12-07T15:00:00Z', null, false), ['a']);
    expect(await rows(db, 'SELECT license_number, name_norm, changed_at, fetched_at FROM licenses ORDER BY license_number')).toEqual([
      { license_number: 'BC1', name_norm: 'SNELLING', changed_at: '2026-12-06T15:00:00Z', fetched_at: '2026-12-07T15:00:00Z' },
      { license_number: 'BC2', name_norm: 'BUILDER BC2', changed_at: '2026-12-07T15:00:00Z', fetched_at: '2026-12-07T15:00:00Z' },
    ]);

    await db.exec("UPDATE licenses SET content_hash = 'old-rules-hash' WHERE license_number = 'BC1'");
    source.version = 'v3';
    await ingestDliLicenses(context(db, source.fetch, '2026-12-08T15:00:00Z', null, false), ['a']);
    expect(await db.prepare("SELECT changed_at FROM licenses WHERE license_number = 'BC1'").first('changed_at')).toBe(
      '2026-12-08T15:00:00Z',
    );
  });

  it('never reports a license removed when its row is skipped as unreadable', async () => {
    const db = createTestDb();
    const files = { a: csv(license('BC1'), license('BC2'), license('BC3')) };
    const source = fakeSource(files);
    await ingestDliLicenses(context(db, source.fetch, '2026-12-06T15:00:00Z', null, true), ['a']);
    files.a = csv(license('BC1'), license('BC2', { status: 'Not A Real Status' }), license('BC3'));
    source.version = 'v2';
    await ingestDliLicenses(context(db, source.fetch, '2026-12-07T15:00:00Z', null, false), ['a']);
    expect(await rows(db, "SELECT event FROM license_events WHERE license_number = 'BC2'")).toEqual([]);
    expect(await rows(db, "SELECT status, removed_at, fetched_at FROM licenses WHERE license_number = 'BC2'")).toEqual([
      { status: 'issued', removed_at: null, fetched_at: '2026-12-07T15:00:00Z' },
    ]);
    expect(await rows(db, "SELECT removed_at FROM people_index WHERE shared_key = 'BC2'")).toEqual([{ removed_at: null }]);
  });

  it('writes skipped rows in chunks too, so mostly unreadable rows never build one huge batch', async () => {
    const db = createTestDb();
    const bad = Array.from({ length: 250 }, (_, n) => license(`BC${n}`, { status: 'Not A Real Status' }));
    const source = fakeSource({ a: csv(license('OK1'), ...bad) });
    const sizes: number[] = [];
    const batch = db.batch.bind(db);
    db.batch = (async (statements: D1PreparedStatement[]) => {
      sizes.push(statements.length);
      return batch(statements);
    }) as D1Database['batch'];
    await ingestDliLicenses(context(db, source.fetch, '2026-12-06T15:00:00Z', null, true), ['a']);
    // At most 100 rows a batch: one readable row's statements plus the skipped rows' updates.
    expect(Math.max(...sizes)).toBeLessThanOrEqual(110);
  });

  it('writes no removed events on the first load', async () => {
    const db = createTestDb();
    const files = { a: csv(license('BC1'), license('BC2')) };
    const source = fakeSource(files);
    await ingestDliLicenses(context(db, source.fetch, '2026-12-06T15:00:00Z', null, true), ['a']);
    files.a = csv(license('BC1'));
    source.version = 'v2';
    await ingestDliLicenses(context(db, source.fetch, '2026-12-06T16:00:00Z', null, true), ['a']);
    expect(await rows(db, "SELECT removed_at FROM licenses WHERE license_number = 'BC2'")).toEqual([
      { removed_at: '2026-12-06T16:00:00Z' },
    ]);
    expect(await rows(db, 'SELECT * FROM license_events')).toEqual([]);
  });

  it('pauses between files when the budget runs out and resumes without marking earlier rows removed', async () => {
    const db = createTestDb();
    const source = fakeSource({ a: csv(license('BC1')), b: csv(license('BC2')) });
    const first = await ingestDliLicenses(context(db, source.fetch, '2026-12-06T15:00:00Z', null, true, 1), ['a', 'b']);
    expect(first).toMatchObject({ done: false, rowsChanged: 1 });
    expect(JSON.parse(first.cursor as string)).toMatchObject({ passStartedAt: '2026-12-06T15:00:00Z', fileIndex: 1, offset: 0 });
    const second = await ingestDliLicenses(context(db, source.fetch, '2026-12-06T16:00:00Z', first.cursor, true), ['a', 'b']);
    expect(second).toMatchObject({ done: true, rowsChanged: 1 });
    expect(await rows(db, 'SELECT license_number, removed_at FROM licenses ORDER BY license_number')).toEqual([
      { license_number: 'BC1', removed_at: null },
      { license_number: 'BC2', removed_at: null },
    ]);
  });

  it('pauses inside a file at a row offset, resumes there, and restarts a file rebuilt in between', async () => {
    const db = createTestDb();
    const numbers = Array.from({ length: 150 }, (_, i) => `BC${String(i).padStart(3, '0')}`);
    const source = fakeSource({ a: csv(...numbers.map((n) => license(n))) });
    const first = await ingestDliLicenses(context(db, source.fetch, '2026-12-06T15:00:00Z', null, true, 1), ['a']);
    expect(first).toMatchObject({ done: false, rowsChanged: 100 });
    expect(JSON.parse(first.cursor as string)).toMatchObject({ fileIndex: 0, offset: 100, etag: '"a-v1"' });
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM licenses')).toEqual([{ n: 100 }]);

    const resumed = await ingestDliLicenses(context(db, source.fetch, '2026-12-06T16:00:00Z', first.cursor, true), ['a']);
    expect(resumed).toMatchObject({ done: true, rowsChanged: 50 });

    const db2 = createTestDb();
    const paused = await ingestDliLicenses(context(db2, source.fetch, '2026-12-06T15:00:00Z', null, true, 1), ['a']);
    source.version = 'v2';
    const restarted = await ingestDliLicenses(context(db2, source.fetch, '2026-12-06T16:00:00Z', paused.cursor, true), ['a']);
    expect(restarted).toMatchObject({ done: true, rowsChanged: 50 });
    expect(await rows(db2, "SELECT COUNT(*) AS n FROM licenses WHERE fetched_at = '2026-12-06T16:00:00Z'")).toEqual([{ n: 150 }]);
  });

  it('pauses before a full chunk when the budget is spent mid-file', async () => {
    const db = createTestDb();
    const numbers = Array.from({ length: 250 }, (_, i) => `BC${String(i).padStart(3, '0')}`);
    const source = fakeSource({ a: csv(...numbers.map((n) => license(n))) });
    const first = await ingestDliLicenses(context(db, source.fetch, '2026-12-06T15:00:00Z', null, true, 1), ['a']);
    expect(JSON.parse(first.cursor as string)).toMatchObject({ offset: 100 });
  });

  it('pauses before the removal step when the budget is spent, then finishes it', async () => {
    const db = createTestDb();
    const files = { a: csv(license('BC1'), license('BC2')) };
    const source = fakeSource(files);
    await ingestDliLicenses(context(db, source.fetch, '2026-12-06T15:00:00Z', null, true), ['a']);
    files.a = csv(license('BC1'));
    source.version = 'v2';
    const paused = await ingestDliLicenses(context(db, source.fetch, '2026-12-07T15:00:00Z', null, false, 1), ['a']);
    expect(paused.done).toBe(false);
    expect(JSON.parse(paused.cursor as string)).toMatchObject({ fileIndex: 1 });
    source.requests = [];
    const finished = await ingestDliLicenses(context(db, source.fetch, '2026-12-07T16:00:00Z', paused.cursor, false), ['a']);
    expect(finished).toMatchObject({ done: true, rowsChanged: 1 });
    expect(source.requests).toEqual([]);
    expect(await rows(db, "SELECT removed_at FROM licenses WHERE license_number = 'BC2'")).toEqual([
      { removed_at: '2026-12-07T16:00:00Z' },
    ]);
  });

  it('does nothing when there is no budget at the start', async () => {
    const db = createTestDb();
    const source = fakeSource();
    const result = await ingestDliLicenses(context(db, source.fetch, '2026-12-06T15:00:00Z', null, true, 0), FILES);
    expect(result).toMatchObject({ done: false, rowsChanged: 0 });
    expect(source.requests).toEqual([]);
  });

  it('runs through the IngestSource interface with the full file list', async () => {
    const source = fakeSource();
    await expect(dliLicenses.run(context(createTestDb(), source.fetch, '2026-12-06T15:00:00Z', null, true))).rejects.toThrow(
      'dli-licenses: MNDLILicRegCertExport_Boiler.csv answered HTTP 404',
    );
  });

  it.each([
    ['an empty file', HEADER, /a has no rows/],
    ['a missing column', 'Lic_Number,Status\n"BC1","Issued"\n', /a has no Bus_Pers column/],
  ])('refuses %s', async (_, body, message) => {
    const source = fakeSource({ a: body });
    await expect(ingestDliLicenses(context(createTestDb(), source.fetch, '2026-12-06T15:00:00Z', null, true), ['a'])).rejects.toThrow(
      message,
    );
  });

  it.each([
    ['an unknown status', license('BC1', { status: 'Pending' }), 'dli-licenses: BC1 has unknown Status "Pending"'],
    ['an unknown holder kind', license('BC1', { kind: 'Other' }), 'dli-licenses: BC1 has unknown Bus_Pers "Other"'],
    ['a bad date', license('BC1', { exp: '2027-03-31' }), 'dli-licenses: BC1 has a Exp_Date that is not MM/DD/YYYY: "2027-03-31"'],
    ['a bad flag', license('BC1', { enf: 'Y' }), 'dli-licenses: BC1 has unknown Enforcement_Action "Y"'],
    ['a row without a license number', license(''), 'dli-licenses: a row has no Lic_Number'],
  ])('skips and counts %s, loading the rows around it', async (_, bad, reason) => {
    const db = createTestDb();
    const ctx = context(db, fakeSource({ a: csv(license('BC0'), bad, license('BC2')) }).fetch, '2026-12-06T15:00:00Z', null, true);
    expect(await ingestDliLicenses(ctx, ['a'])).toMatchObject({ done: true, rowsChanged: 2 });
    expect(await rows(db, 'SELECT license_number FROM licenses ORDER BY license_number')).toEqual([
      { license_number: 'BC0' },
      { license_number: 'BC2' },
    ]);
    expect(ctx.skips).toEqual({ checked: 3, skipped: 1, first: reason });
  });

  it('stores Withdrawn as terminated and Denied as revoked, keeping the published status', async () => {
    // Rows as the 2026-12-07 exports published them (1B803283 broke the live run); people's names and addresses are made up.
    const withdrawn = row([
      'Personal',
      'Boiler',
      '1st Class B Engineer',
      'Jane Q Sample',
      '',
      '1 Sample Trail',
      '',
      'Cushing',
      'MN',
      '56443',
      '',
      '',
      '1B803283',
      'Withdrawn',
      '10/27/2023',
      '10/31/2025',
      '0',
      '',
    ]);
    const denied = row([
      'Business',
      'Mechanical Contractor Bond',
      'Mechanical Contractor Bond',
      'FIRE PROTECTION EQUIPMENT INC',
      '',
      '2020 BROADWAY ST NE',
      'STE 100',
      'Minneapolis',
      'MN',
      '55413',
      '',
      '',
      'MB100054',
      'Denied',
      '12/12/2023',
      '12/12/2025',
      '0',
      '',
    ]);
    const duplicate = row([
      'Personal',
      'Contractor Registration',
      'Sole Proprietor or Individual',
      'John Sample',
      '',
      '1 Sample Dr',
      '524',
      'Eden Prairie',
      'MN',
      '55344',
      '',
      '',
      'IR812376',
      'Denied- Duplicate',
      '03/07/2025',
      '12/31/2025',
      '0',
      '',
    ]);
    const db = createTestDb();
    const ctx = context(db, fakeSource({ a: csv(withdrawn, denied, duplicate) }).fetch, '2026-12-07T15:00:00Z', null, true);
    expect(await ingestDliLicenses(ctx, ['a'])).toMatchObject({ done: true, rowsChanged: 3 });
    expect(await rows(db, 'SELECT license_number, status, status_raw FROM licenses ORDER BY license_number')).toEqual([
      { license_number: '1B803283', status: 'terminated', status_raw: 'Withdrawn' },
      { license_number: 'IR812376', status: 'revoked', status_raw: 'Denied- Duplicate' },
      { license_number: 'MB100054', status: 'revoked', status_raw: 'Denied' },
    ]);
    expect(ctx.skips).toEqual({ checked: 3, skipped: 0, first: null });
  });

  it('resumes after the last stored row when skipped rows sit in the chunk the budget cut short', async () => {
    const db = createTestDb();
    const good = (from: number, count: number) => Array.from({ length: count }, (_, i) => license(`BC${from + i}`));
    const bad = Array.from({ length: 5 }, (_, i) => license(`BAD${i}`, { status: 'Pending' }));
    const source = fakeSource({ a: csv(...good(0, 145), ...bad) });
    const first = await ingestDliLicenses(context(db, source.fetch, '2026-12-06T15:00:00Z', null, true, 1), ['a']);
    expect(JSON.parse(first.cursor as string)).toMatchObject({ offset: 100 });
    await ingestDliLicenses(context(db, source.fetch, '2026-12-06T16:00:00Z', first.cursor, true), ['a']);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM licenses')).toEqual([{ n: 145 }]);
  });

  it('keeps blanks as null, reads a short row, and ends cleanly on a full chunk', async () => {
    const db = createTestDb();
    const blank = row(['Personal', 'Electrical', '', 'NO ADDRESS', '', '', '', '', 'MN', '', '', '', 'EA000', 'Expired', '', '', '0']);
    const numbers = Array.from({ length: 99 }, (_, i) => `BC${String(i).padStart(3, '0')}`);
    const source = fakeSource({ a: csv(blank, ...numbers.map((n) => license(n))) });
    const result = await ingestDliLicenses(context(db, source.fetch, '2026-12-06T15:00:00Z', null, true), ['a']);
    expect(result).toMatchObject({ done: true, rowsChanged: 100 });
    expect(
      await rows(
        db,
        "SELECT address, license_subtype, original_date, expires_on, renewal_in_progress FROM licenses WHERE license_number = 'EA000'",
      ),
    ).toEqual([{ address: null, license_subtype: null, original_date: null, expires_on: null, renewal_in_progress: 0 }]);
  });

  it('leaves source_as_of empty when Last-Modified is missing', async () => {
    const db = createTestDb();
    const fetch: SourceFetch = async () => new Response(csv(license('BC1')));
    await ingestDliLicenses(context(db, fetch, '2026-12-06T15:00:00Z', null, true), ['a']);
    expect(await rows(db, 'SELECT source_as_of FROM licenses')).toEqual([{ source_as_of: null }]);
  });
});
