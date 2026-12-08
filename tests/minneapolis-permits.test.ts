import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { ingestMinneapolisPermits, LAYER_URL, minneapolisPermits, toPermit } from '../src/ingest/minneapolis-permits.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

type Attributes = Record<string, string | number | null>;
type ToPermitInput = Parameters<typeof toPermit>[0];

const FIXTURE: { features: { attributes: Attributes }[] } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'minneapolis-permits.json'), 'utf8'),
);
const NOW = '2026-12-06T15:00:00Z';
const NEXT_DAY = '2026-12-07T15:00:00Z';
const NEXT_MONTH = '2027-01-06T15:00:00Z';
const EDIT_DATE = 1796566054370;
const ACTIVE = "status IN ('Issued','Open','In Process','Stop Work')";

function permit(shape: number, overrides: Attributes = {}): Attributes {
  return { ...FIXTURE.features[shape].attributes, ...overrides };
}

function fakeLayer(features: Attributes[]) {
  const layer = { features, editDate: EDIT_DATE as number | null, requests: [] as string[], pageRows: 2 };
  const fetch: SourceFetch = async (url) => {
    layer.requests.push(url);
    if (url === `${LAYER_URL}?f=json`) return Response.json({ editingInfo: { dataLastEditDate: layer.editDate } });
    expect(url.startsWith(`${LAYER_URL}/query?`)).toBe(true);
    const where = new URL(url).searchParams.get('where') as string;
    const after = (/permitNumber > '(.*)'$/.exec(where) as RegExpExecArray)[1].replace(/''/g, "'");
    const rest = layer.features
      .filter((f) => (f.permitNumber as string) > after)
      .sort((a, b) => String(a.permitNumber).localeCompare(String(b.permitNumber)));
    return Response.json({
      features: rest.slice(0, layer.pageRows).map((attributes) => ({ attributes })),
      exceededTransferLimit: rest.length > layer.pageRows,
    });
  };
  return Object.assign(layer, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, now: string, cursor: string | null, queriesLeft = 900): IngestContext {
  return { db, fetch, now, cursor, firstLoad: cursor === null, budget: { deadline: Date.now() + 60_000, queriesLeft } };
}

async function rows<T = Record<string, unknown>>(db: D1Database, sql: string): Promise<T[]> {
  return (await db.prepare(sql).all<T>()).results;
}

const wheres = (requests: string[]) =>
  requests.filter((url) => url.includes('/query?')).map((url) => new URL(url).searchParams.get('where'));

describe('minneapolis-permits', () => {
  it('runs daily', () => {
    expect(minneapolisPermits).toMatchObject({ id: 'minneapolis-permits', intervalHours: 24 });
  });

  it('maps a permit to the permits columns', () => {
    expect(toPermit(permit(0) as ToPermitInput)).toEqual({
      row: {
        permit_number: 'BLDG0000001',
        agency_id: 'city-minneapolis',
        city_name: 'Minneapolis',
        county_fips: '27053',
        permit_type: 'Res',
        sub_type: 'SFD',
        work_type: 'Misc',
        description: 'Rebuild example chimney above roof',
        status: 'issued',
        status_raw: 'Issued',
        issued_on: '2026-12-04',
        finaled_on: null,
        address: '100 EXAMPLE AVE S',
        address_norm: '100 EXAMPLE AVE S|MINNEAPOLIS',
        county_pin: '0000000000001',
        state_pin: '27053-0000000000001',
        valuation_cents: 500000,
        fees_cents: 17050,
        contractor_name: 'Example Masonry Inc',
        contractor_name_norm: 'EXAMPLE MASONRY',
      },
      applicant: { name: 'Example Masonry Inc', address: '1 Fake St N, Sampleton' },
      owner: 'JANE Q SAMPLE',
    });
    // Dates are Central: midnight UTC on 2026-01-01 is still 2025-12-31 in Minneapolis.
    expect(toPermit(permit(1) as ToPermitInput).row).toMatchObject({
      status: 'finaled',
      issued_on: '2025-12-31',
      finaled_on: '2026-09-21',
    });
    expect(toPermit(permit(2) as ToPermitInput).row).toMatchObject({ status: 'expired', description: null, valuation_cents: 0 });
  });

  it('reads statuses, owners who pulled their own permit, and odd addresses and parcels', () => {
    const map = (overrides: Attributes) => toPermit(permit(0, overrides) as ToPermitInput);
    expect(
      ['Closed', 'Open', 'Stop Work', 'In Process', 'Cancelled', 'Void', 'Withdrawn', 'Denied', 'Paused', null].map(
        (status) => map({ status }).row.status,
      ),
    ).toEqual(['finaled', 'issued', 'issued', 'applied', 'cancelled', 'cancelled', 'cancelled', 'other', 'other', 'other']);
    const self = map({ applicantName: 'Jane Q. Sample', applicantAddress1: null, applicantCity: null });
    expect(self.row).toMatchObject({ contractor_name: null, contractor_name_norm: null });
    expect(self.applicant).toEqual({ name: 'Jane Q. Sample', address: null });
    expect(map({ applicantName: '  ', fullName: null })).toMatchObject({ applicant: null, owner: null, row: { contractor_name: null } });
    expect(map({ Display: 'NICOLLET MALL', APN: '12345' }).row).toMatchObject({ address_norm: null, county_pin: '12345', state_pin: null });
    expect(map({ Display: null, APN: null }).row).toMatchObject({ address: null, address_norm: null, state_pin: null });
    expect(map({ permit_Value: null, totalFees: null }).row).toMatchObject({ valuation_cents: null, fees_cents: null });
    expect(() => map({ permitNumber: null })).toThrow('minneapolis-permits: a permit has no permitNumber');
    expect(() => map({ totalFees: 'ten' })).toThrow('minneapolis-permits: BLDG0000001 has a non-numeric totalFees "ten"');
  });

  it('loads every permit first, with contacts and people_index rows', async () => {
    const db = createTestDb();
    const layer = fakeLayer([permit(0), permit(1), permit(2)]);
    const result = await ingestMinneapolisPermits(context(db, layer.fetch, NOW, null));
    expect(result).toMatchObject({ done: true, rowsChanged: 3 });
    expect(JSON.parse(result.cursor as string)).toEqual({ editDate: EDIT_DATE, lastFullAt: NOW });
    expect(wheres(layer.requests)).toEqual(["permitNumber > ''", "permitNumber > 'BLDG0000002'"]);
    const query = new URL(layer.requests[1]).searchParams;
    expect(Object.fromEntries(query)).toMatchObject({ orderByFields: 'permitNumber', returnGeometry: 'false', resultRecordCount: '1000' });

    const [first] = await rows(db, "SELECT * FROM permits WHERE permit_number = 'BLDG0000001'");
    expect(first).toMatchObject({
      source_id: 'minneapolis-permits',
      source_record_id: 'BLDG0000001',
      source_as_of: '2026-12-06T14:07:34Z',
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
      state_pin: '27053-0000000000001',
    });
    expect(
      await rows(db, 'SELECT role, role_raw, name, name_norm, address FROM permit_contacts WHERE permit_id = 1 ORDER BY role'),
    ).toEqual([
      {
        role: 'applicant',
        role_raw: 'applicantName',
        name: 'Example Masonry Inc',
        name_norm: 'EXAMPLE MASONRY',
        address: '1 Fake St N, Sampleton',
      },
      { role: 'owner', role_raw: 'fullName', name: 'JANE Q SAMPLE', name_norm: 'JANE Q SAMPLE', address: null },
    ]);
    expect(
      await rows(
        db,
        "SELECT name, entity_kind, role, shared_key, source_as_of FROM people_index WHERE record_table = 'permits' AND record_id = 2 ORDER BY role",
      ),
    ).toEqual([
      {
        name: 'EXAMPLE CONSTRUCTION',
        entity_kind: 'unknown',
        role: 'permit_applicant',
        shared_key: null,
        source_as_of: '2026-12-06T14:07:34Z',
      },
      {
        name: 'EXAMPLE HOLDINGS LLC',
        entity_kind: 'business',
        role: 'permit_owner',
        shared_key: null,
        source_as_of: '2026-12-06T14:07:34Z',
      },
    ]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM people_index')).toEqual([{ n: 6 }]);
  });

  it('loads a permit without an applicant or owner, and indexes no name that normalizes to nothing', async () => {
    const db = createTestDb();
    const layer = fakeLayer([permit(0, { applicantName: ' ', fullName: '---' }), permit(1, { fullName: null })]);
    await ingestMinneapolisPermits(context(db, layer.fetch, NOW, null));
    expect(await rows(db, 'SELECT permit_id, role, name, name_norm FROM permit_contacts ORDER BY permit_id')).toEqual([
      { permit_id: 1, role: 'owner', name: '---', name_norm: null },
      { permit_id: 2, role: 'applicant', name: 'EXAMPLE CONSTRUCTION', name_norm: 'EXAMPLE CONSTRUCTION' },
    ]);
    expect(await rows(db, 'SELECT record_id, role FROM people_index')).toEqual([{ record_id: 2, role: 'permit_applicant' }]);
    expect(await rows(db, 'SELECT contractor_name FROM permits ORDER BY permit_number')).toEqual([
      { contractor_name: null },
      { contractor_name: 'EXAMPLE CONSTRUCTION' },
    ]);
  });

  it('skips a day when the layer was not republished, then reads recent and active permits', async () => {
    const db = createTestDb();
    const layer = fakeLayer([permit(0), permit(1)]);
    const loaded = await ingestMinneapolisPermits(context(db, layer.fetch, NOW, null));

    layer.requests = [];
    const unchanged = await ingestMinneapolisPermits(context(db, layer.fetch, NEXT_DAY, loaded.cursor));
    expect(unchanged).toEqual({ done: true, cursor: loaded.cursor, rowsChanged: 0 });
    expect(layer.requests).toEqual([`${LAYER_URL}?f=json`]);

    layer.requests = [];
    layer.editDate = EDIT_DATE + 86_400_000;
    layer.features = [permit(0, { status: 'Closed', completeDate: 1796500000000, applicantName: 'New Masonry LLC' }), permit(1)];
    const recent = await ingestMinneapolisPermits(context(db, layer.fetch, NEXT_DAY, loaded.cursor));
    expect(recent).toMatchObject({ done: true, rowsChanged: 1 });
    expect(JSON.parse(recent.cursor as string)).toEqual({ editDate: EDIT_DATE + 86_400_000, lastFullAt: NOW });
    const since = "TIMESTAMP '2026-11-23 00:00:00'";
    expect(wheres(layer.requests)).toEqual([`(issueDate >= ${since} OR completeDate >= ${since} OR ${ACTIVE}) AND permitNumber > ''`]);

    expect(
      await rows(
        db,
        'SELECT permit_number, status, finaled_on, contractor_name, first_seen_at, changed_at FROM permits ORDER BY permit_number',
      ),
    ).toEqual([
      {
        permit_number: 'BLDG0000001',
        status: 'finaled',
        finaled_on: '2026-12-05',
        contractor_name: 'New Masonry LLC',
        first_seen_at: NOW,
        changed_at: NEXT_DAY,
      },
      {
        permit_number: 'BLDG0000002',
        status: 'finaled',
        finaled_on: '2026-09-21',
        contractor_name: 'EXAMPLE CONSTRUCTION',
        first_seen_at: NOW,
        changed_at: NOW,
      },
    ]);
    expect(await rows(db, "SELECT name FROM permit_contacts WHERE permit_id = 1 AND role = 'applicant'")).toEqual([
      { name: 'New Masonry LLC' },
    ]);
    expect(
      await rows(db, "SELECT name, entity_kind, first_seen_at FROM people_index WHERE record_id = 1 AND role = 'permit_applicant'"),
    ).toEqual([{ name: 'New Masonry LLC', entity_kind: 'business', first_seen_at: NEXT_DAY }]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM permit_contacts')).toEqual([{ n: 4 }]);
  });

  it('marks permits gone from a monthly full pass removed, and restores one that returns', async () => {
    const db = createTestDb();
    const layer = fakeLayer([permit(0), permit(1)]);
    const loaded = await ingestMinneapolisPermits(context(db, layer.fetch, NOW, null));

    layer.features = [permit(1)];
    const full = await ingestMinneapolisPermits(context(db, layer.fetch, NEXT_MONTH, loaded.cursor));
    expect(full).toMatchObject({ done: true, rowsChanged: 1 });
    expect(JSON.parse(full.cursor as string)).toMatchObject({ lastFullAt: NEXT_MONTH });
    expect(await rows(db, 'SELECT permit_number, removed_at FROM permits ORDER BY permit_number')).toEqual([
      { permit_number: 'BLDG0000001', removed_at: NEXT_MONTH },
      { permit_number: 'BLDG0000002', removed_at: null },
    ]);
    expect(await rows(db, 'SELECT DISTINCT removed_at FROM people_index WHERE record_id = 1')).toEqual([{ removed_at: NEXT_MONTH }]);

    layer.features = [permit(0), permit(1)];
    layer.editDate = EDIT_DATE + 2 * 86_400_000;
    const later = '2027-01-07T15:00:00Z';
    await ingestMinneapolisPermits(context(db, layer.fetch, later, full.cursor));
    expect(await rows(db, "SELECT removed_at FROM permits WHERE permit_number = 'BLDG0000001'")).toEqual([{ removed_at: null }]);
    expect(await rows(db, 'SELECT DISTINCT removed_at FROM people_index WHERE record_id = 1')).toEqual([{ removed_at: null }]);
  });

  it('pauses when the budget runs out and resumes after the last permit written', async () => {
    const db = createTestDb();
    const layer = fakeLayer([permit(0), permit(1), permit(2)]);
    layer.pageRows = 1000;
    const paused = await ingestMinneapolisPermits(context(db, layer.fetch, NOW, null, 0));
    expect(paused).toMatchObject({ done: false, rowsChanged: 0 });
    expect(JSON.parse(paused.cursor as string).pass).toMatchObject({ full: true, startedAt: NOW, afterNumber: '', seen: 0 });

    const resumed = await ingestMinneapolisPermits(context(db, layer.fetch, NEXT_DAY, paused.cursor, 1));
    expect(resumed).toMatchObject({ done: false, rowsChanged: 3 });
    expect(JSON.parse(resumed.cursor as string).pass).toMatchObject({ afterNumber: 'BLDG0000003', seen: 3 });

    layer.requests = [];
    const finished = await ingestMinneapolisPermits(context(db, layer.fetch, NEXT_DAY, resumed.cursor));
    expect(finished).toMatchObject({ done: true, rowsChanged: 0 });
    expect(JSON.parse(finished.cursor as string)).toEqual({ editDate: EDIT_DATE, lastFullAt: NOW });
    expect(wheres(layer.requests)).toEqual(["permitNumber > 'BLDG0000003'"]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM permits WHERE removed_at IS NULL')).toEqual([{ n: 3 }]);
  });

  it('pauses between chunks of one page and resumes without rereading what it wrote', async () => {
    const db = createTestDb();
    const numbered = Array.from({ length: 150 }, (_, index) => permit(index % 3, { permitNumber: `P${String(index).padStart(3, '0')}` }));
    const layer = fakeLayer(numbered);
    layer.pageRows = 1000;
    const paused = await ingestMinneapolisPermits(context(db, layer.fetch, NOW, null, 1));
    expect(paused).toMatchObject({ done: false, rowsChanged: 100 });
    expect(JSON.parse(paused.cursor as string).pass).toMatchObject({ afterNumber: 'P099', seen: 100 });

    layer.requests = [];
    const finished = await ingestMinneapolisPermits(context(db, layer.fetch, NOW, paused.cursor));
    expect(finished).toMatchObject({ done: true, rowsChanged: 50 });
    expect(wheres(layer.requests)).toEqual(["permitNumber > 'P099'"]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM permits WHERE removed_at IS NULL')).toEqual([{ n: 150 }]);
  });

  it('quotes permit numbers in the where clause and starts a pass when the layer gives no edit date', async () => {
    const db = createTestDb();
    const layer = fakeLayer([permit(0, { permitNumber: "O'NEIL1" })]);
    layer.editDate = null;
    const loaded = await ingestMinneapolisPermits(context(db, layer.fetch, NOW, null));
    expect(wheres(layer.requests)).toEqual(["permitNumber > ''"]);
    expect(JSON.parse(loaded.cursor as string)).toEqual({ editDate: null, lastFullAt: NOW });
    expect(await rows(db, 'SELECT source_as_of FROM permits')).toEqual([{ source_as_of: null }]);

    layer.requests = [];
    layer.pageRows = 1;
    layer.features.push(permit(1, { permitNumber: 'P2' }));
    await ingestMinneapolisPermits(context(db, layer.fetch, NEXT_DAY, loaded.cursor));
    expect(wheres(layer.requests)).toHaveLength(2);
    expect(wheres(layer.requests)[1]).toMatch(/permitNumber > 'O''NEIL1'$/);
  });

  it('fails with a named error instead of guessing', async () => {
    const db = createTestDb();
    const answer =
      (body: unknown, status = 200): SourceFetch =>
      async (url) =>
        url.endsWith('?f=json') ? Response.json({ editingInfo: { dataLastEditDate: EDIT_DATE } }) : Response.json(body, { status });
    const run = (fetch: SourceFetch) => ingestMinneapolisPermits(context(db, fetch, NOW, null));
    await expect(run(answer({}, 503))).rejects.toThrow('minneapolis-permits: query answered HTTP 503');
    await expect(run(answer({ error: { message: 'Invalid query' } }))).rejects.toThrow('minneapolis-permits: query failed: Invalid query');
    await expect(run(answer({ error: { code: 400 } }))).rejects.toThrow('minneapolis-permits: query failed: {"code":400}');
    await expect(run(answer({}))).rejects.toThrow('minneapolis-permits: query answer has no features');
    await expect(run(answer({ features: [] }))).rejects.toThrow('refusing to treat every permit as removed');
    await expect(run(async () => new Response('', { status: 500 }))).rejects.toThrow('minneapolis-permits: layer info answered HTTP 500');
  });
});
