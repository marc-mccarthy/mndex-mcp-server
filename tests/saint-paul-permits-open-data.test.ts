import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import {
  ingestSaintPaulPermitsOpenData,
  LAYER_URL,
  saintPaulPermitsOpenData,
  toPermit,
} from '../src/ingest/saint-paul-permits-open-data.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

type Attributes = Record<string, string | number | null>;
type ToPermitInput = Parameters<typeof toPermit>[0];

const FIXTURE: { features: { attributes: Attributes }[] } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'saint-paul-permits-open-data.json'), 'utf8'),
);
const NOW = '2026-12-06T15:00:00Z';
const NEXT_QUARTER = '2027-03-07T15:00:00Z';
const EDIT_DATE = 1751374384984;
const AS_OF = '2025-07-01T12:53:04Z';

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
    const after = Number((/^OBJECTID > (\d+)$/.exec(where) as RegExpExecArray)[1]);
    const rest = layer.features
      .filter((f) => (f.OBJECTID as number) > after)
      .sort((a, b) => (a.OBJECTID as number) - (b.OBJECTID as number));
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

describe('saint-paul-permits-open-data', () => {
  it('runs quarterly', () => {
    expect(saintPaulPermitsOpenData).toMatchObject({ id: 'saint-paul-permits-open-data', intervalHours: 2184 });
  });

  it('maps a permit to the permits columns', () => {
    expect(toPermit(permit(0) as ToPermitInput)).toEqual({
      row: {
        permit_number: '25-000001',
        agency_id: 'city-saint-paul',
        city_name: 'Saint Paul',
        county_fips: '27123',
        permit_type: 'Plumbing/Gasfitting/Inside Water Piping',
        sub_type: 'Plumbing/Inside Water (All)',
        work_type: 'Residential Replace',
        description: 'Install example basement bath',
        status: 'issued',
        status_raw: 'Active/Issued',
        issued_on: '2025-06-30',
        finaled_on: null,
        expires_on: '2025-12-27',
        address: '100 EXAMPLE AVE',
        address_norm: '100 EXAMPLE AVE|SAINT PAUL',
        county_pin: '000000000001',
        state_pin: '27123-000000000001',
        valuation_cents: 900000,
        valuation_kind: 'estimated',
        contractor_name: 'JANE SAMPLE EXAMPLE PLBG',
        contractor_name_norm: 'JANE SAMPLE EXAMPLE PLBG',
      },
      contractorAddress: '1 FAKE AVE S SAMPLETON MN 55100 0000',
    });
    expect(toPermit(permit(1) as ToPermitInput).row).toMatchObject({
      status: 'finaled',
      issued_on: '2020-09-13',
      finaled_on: '2020-11-10',
      expires_on: '2021-03-06',
      contractor_name_norm: 'JOHN EXAMPLE EXAMPLE ROOFING',
    });
    expect(toPermit(permit(2) as ToPermitInput).row).toMatchObject({ valuation_cents: 399500, valuation_kind: 'state' });
  });

  it('reads statuses, missing values and odd addresses and parcels', () => {
    const map = (overrides: Attributes) => toPermit(permit(0, overrides) as ToPermitInput);
    expect(
      ['Issued', 'Inspected', 'In Process', 'Finaled', 'Finaled - No Inspection', 'Void', null].map((STATUS) => map({ STATUS }).row.status),
    ).toEqual(['issued', 'issued', 'applied', 'finaled', 'finaled', 'other', 'other']);
    expect(map({ EST_VALUE_OF_WORK: null, STATE_VALUATION: null }).row).toMatchObject({ valuation_cents: null, valuation_kind: null });
    expect(map({ EST_VALUE_OF_WORK: 0, STATE_VALUATION: 50 }).row).toMatchObject({ valuation_cents: 0, valuation_kind: 'estimated' });
    expect(map({ ADDRESS: 'UNIVERSITY AVE', PIN: '1234' }).row).toMatchObject({ address_norm: null, county_pin: '1234', state_pin: null });
    expect(map({ ADDRESS: null, PIN: null }).row).toMatchObject({ address: null, address_norm: null, state_pin: null });
    expect(map({ CONTRACTORNAME: ' ', CONTRACTORADDRESS: null })).toMatchObject({
      row: { contractor_name: null, contractor_name_norm: null },
      contractorAddress: null,
    });
    expect(() => map({ PERMITNUMBER: null })).toThrow('saint-paul-permits-open-data: a permit has no PERMITNUMBER');
    expect(() => map({ ISSUEDATE: 'June' })).toThrow('saint-paul-permits-open-data: 25-000001 has a non-numeric ISSUEDATE "June"');
  });

  it('loads every permit with its contractor contact and people_index row', async () => {
    const db = createTestDb();
    const layer = fakeLayer([permit(0), permit(1), permit(2)]);
    const result = await ingestSaintPaulPermitsOpenData(context(db, layer.fetch, NOW, null));
    expect(result).toMatchObject({ done: true, rowsChanged: 3 });
    expect(JSON.parse(result.cursor as string)).toEqual({ editDate: EDIT_DATE });
    expect(wheres(layer.requests)).toEqual(['OBJECTID > 0', 'OBJECTID > 2']);
    const query = new URL(layer.requests[1]).searchParams;
    expect(Object.fromEntries(query)).toMatchObject({ orderByFields: 'OBJECTID', returnGeometry: 'false', resultRecordCount: '2000' });

    const [first] = await rows(db, "SELECT * FROM permits WHERE permit_number = '25-000001'");
    expect(first).toMatchObject({
      source_id: 'saint-paul-permits-open-data',
      source_record_id: '25-000001',
      source_as_of: AS_OF,
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
      expires_on: '2025-12-27',
      state_pin: '27123-000000000001',
    });
    expect(await rows(db, 'SELECT permit_id, role, role_raw, name, name_norm, address FROM permit_contacts WHERE permit_id = 2')).toEqual([
      {
        permit_id: 2,
        role: 'contractor',
        role_raw: 'CONTRACTORNAME',
        name: 'JOHN EXAMPLE EXAMPLE ROOFING INC',
        name_norm: 'JOHN EXAMPLE EXAMPLE ROOFING',
        address: '2 SAMPLE RD FAKETOWN MN 55100',
      },
    ]);
    expect(
      await rows(
        db,
        "SELECT record_id, name, entity_kind, role, shared_key, source_as_of FROM people_index WHERE record_table = 'permits' ORDER BY record_id",
      ),
    ).toEqual([
      {
        record_id: 1,
        name: 'JANE SAMPLE EXAMPLE PLBG',
        entity_kind: 'unknown',
        role: 'permit_contractor',
        shared_key: null,
        source_as_of: AS_OF,
      },
      {
        record_id: 2,
        name: 'JOHN EXAMPLE EXAMPLE ROOFING INC',
        entity_kind: 'business',
        role: 'permit_contractor',
        shared_key: null,
        source_as_of: AS_OF,
      },
      {
        record_id: 3,
        name: 'EXAMPLE MASONRY COMPANY',
        entity_kind: 'business',
        role: 'permit_contractor',
        shared_key: null,
        source_as_of: AS_OF,
      },
    ]);
  });

  it('loads a permit without a contractor, and indexes no name that normalizes to nothing', async () => {
    const db = createTestDb();
    const layer = fakeLayer([permit(0, { CONTRACTORNAME: null }), permit(1, { CONTRACTORNAME: '---' })]);
    await ingestSaintPaulPermitsOpenData(context(db, layer.fetch, NOW, null));
    expect(await rows(db, 'SELECT permit_id, name, name_norm FROM permit_contacts')).toEqual([
      { permit_id: 2, name: '---', name_norm: null },
    ]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM people_index')).toEqual([{ n: 0 }]);
  });

  it('skips a quarter when the layer was not republished, else reloads, marks missing permits removed and rewrites changed ones', async () => {
    const db = createTestDb();
    const layer = fakeLayer([permit(0), permit(1), permit(2)]);
    const loaded = await ingestSaintPaulPermitsOpenData(context(db, layer.fetch, NOW, null));

    layer.requests = [];
    const unchanged = await ingestSaintPaulPermitsOpenData(context(db, layer.fetch, NEXT_QUARTER, loaded.cursor));
    expect(unchanged).toEqual({ done: true, cursor: loaded.cursor, rowsChanged: 0 });
    expect(layer.requests).toEqual([`${LAYER_URL}?f=json`]);

    layer.editDate = EDIT_DATE + 1000;
    layer.features = [permit(0, { STATUS: 'Finaled', CONTRACTORNAME: 'NEW PLUMBING LLC' }), permit(1)];
    const reloaded = await ingestSaintPaulPermitsOpenData(context(db, layer.fetch, NEXT_QUARTER, loaded.cursor));
    expect(reloaded).toMatchObject({ done: true, rowsChanged: 2 });
    expect(JSON.parse(reloaded.cursor as string)).toEqual({ editDate: EDIT_DATE + 1000 });
    expect(await rows(db, 'SELECT permit_number, status, contractor_name, changed_at, removed_at FROM permits ORDER BY id')).toEqual([
      { permit_number: '25-000001', status: 'finaled', contractor_name: 'NEW PLUMBING LLC', changed_at: NEXT_QUARTER, removed_at: null },
      {
        permit_number: '20-000002',
        status: 'finaled',
        contractor_name: 'JOHN EXAMPLE EXAMPLE ROOFING INC',
        changed_at: NOW,
        removed_at: null,
      },
      {
        permit_number: '25-000003',
        status: 'issued',
        contractor_name: 'EXAMPLE MASONRY COMPANY',
        changed_at: NOW,
        removed_at: NEXT_QUARTER,
      },
    ]);
    expect(await rows(db, 'SELECT record_id, name, first_seen_at, removed_at FROM people_index ORDER BY record_id')).toEqual([
      { record_id: 1, name: 'NEW PLUMBING LLC', first_seen_at: NEXT_QUARTER, removed_at: null },
      { record_id: 2, name: 'JOHN EXAMPLE EXAMPLE ROOFING INC', first_seen_at: NOW, removed_at: null },
      { record_id: 3, name: 'EXAMPLE MASONRY COMPANY', first_seen_at: NOW, removed_at: NEXT_QUARTER },
    ]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM permit_contacts')).toEqual([{ n: 3 }]);
  });

  it('reloads each quarter when the layer gives no edit date', async () => {
    const db = createTestDb();
    const layer = fakeLayer([permit(0)]);
    layer.editDate = null;
    const loaded = await ingestSaintPaulPermitsOpenData(context(db, layer.fetch, NOW, null));
    expect(JSON.parse(loaded.cursor as string)).toEqual({ editDate: null });
    expect(await rows(db, 'SELECT source_as_of FROM permits')).toEqual([{ source_as_of: null }]);
    layer.requests = [];
    await ingestSaintPaulPermitsOpenData(context(db, layer.fetch, NEXT_QUARTER, loaded.cursor));
    expect(wheres(layer.requests)).toEqual(['OBJECTID > 0']);
  });

  it('pauses when the budget runs out and resumes after the last permit written', async () => {
    const db = createTestDb();
    const layer = fakeLayer([permit(0), permit(1), permit(2)]);
    layer.pageRows = 2000;
    const paused = await ingestSaintPaulPermitsOpenData(context(db, layer.fetch, NOW, null, 0));
    expect(paused).toMatchObject({ done: false, rowsChanged: 0 });
    expect(JSON.parse(paused.cursor as string)).toEqual({
      editDate: EDIT_DATE,
      pass: { startedAt: NOW, asOf: AS_OF, afterId: 0, seen: 0 },
    });

    const resumed = await ingestSaintPaulPermitsOpenData(context(db, layer.fetch, NOW, paused.cursor, 1));
    expect(resumed).toMatchObject({ done: false, rowsChanged: 3 });
    expect(JSON.parse(resumed.cursor as string).pass).toMatchObject({ afterId: 3, seen: 3 });

    layer.requests = [];
    const finished = await ingestSaintPaulPermitsOpenData(context(db, layer.fetch, NOW, resumed.cursor));
    expect(finished).toMatchObject({ done: true, rowsChanged: 0 });
    expect(wheres(layer.requests)).toEqual(['OBJECTID > 3']);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM permits WHERE removed_at IS NULL')).toEqual([{ n: 3 }]);
  });

  it('pauses between chunks of one page and resumes without rereading what it wrote', async () => {
    const db = createTestDb();
    const numbered = Array.from({ length: 200 }, (_, index) => permit(index % 3, { OBJECTID: index + 1, PERMITNUMBER: `P${index}` }));
    const layer = fakeLayer(numbered);
    layer.pageRows = 2000;
    const paused = await ingestSaintPaulPermitsOpenData(context(db, layer.fetch, NOW, null, 1));
    expect(paused).toMatchObject({ done: false, rowsChanged: 140 });
    expect(JSON.parse(paused.cursor as string).pass).toMatchObject({ afterId: 140, seen: 140 });

    layer.requests = [];
    const finished = await ingestSaintPaulPermitsOpenData(context(db, layer.fetch, NOW, paused.cursor));
    expect(finished).toMatchObject({ done: true, rowsChanged: 60 });
    expect(wheres(layer.requests)).toEqual(['OBJECTID > 140']);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM permits WHERE removed_at IS NULL')).toEqual([{ n: 200 }]);
  });

  it('fails with a named error instead of guessing', async () => {
    const db = createTestDb();
    const answer =
      (body: unknown, status = 200): SourceFetch =>
      async (url) =>
        url.endsWith('?f=json') ? Response.json({ editingInfo: { dataLastEditDate: EDIT_DATE } }) : Response.json(body, { status });
    const run = (fetch: SourceFetch) => ingestSaintPaulPermitsOpenData(context(db, fetch, NOW, null));
    const source = 'saint-paul-permits-open-data';
    await expect(run(answer({}, 503))).rejects.toThrow(`${source}: query answered HTTP 503`);
    await expect(run(answer({ error: { message: 'Invalid query' } }))).rejects.toThrow(`${source}: query failed: Invalid query`);
    await expect(run(answer({ error: { code: 400 } }))).rejects.toThrow(`${source}: query failed: {"code":400}`);
    await expect(run(answer({}))).rejects.toThrow(`${source}: query answer has no features`);
    await expect(run(answer({ features: [] }))).rejects.toThrow('refusing to treat every permit as removed');
    await expect(run(answer({ features: [{ attributes: permit(0, { OBJECTID: null }) }] }))).rejects.toThrow(
      `${source}: a permit has no integer OBJECTID`,
    );
    await expect(run(async () => new Response('', { status: 500 }))).rejects.toThrow(`${source}: layer info answered HTTP 500`);
  });
});
