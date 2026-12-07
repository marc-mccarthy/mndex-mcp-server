import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { ingestMetrogisParcels, LAYER_URL, metrogisParcels, OUT_FIELDS, PAGE_ROWS, toParcelRow } from '../src/ingest/metrogis-parcels.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

type Attributes = Record<string, string | number | null>;
interface Feature {
  attributes: Attributes;
  geometry: { x: number; y: number } | null;
}

const FIXTURE: { features: Feature[] } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'metrogis-parcels.json'), 'utf8'),
);
const BASE = FIXTURE.features[0];
const NOW = '2026-12-06T15:00:00Z';
const LATER = '2026-12-13T15:00:00Z';

function parcel(objectId: number, overrides: Attributes = {}): Feature {
  const pin = String(objectId).padStart(12, '0');
  return {
    attributes: { ...BASE.attributes, OBJECTID: objectId, COUNTY_PIN: pin, STATE_PIN: `27123-${pin}`, ...overrides },
    geometry: BASE.geometry,
  };
}

interface FakeLayer {
  features: Feature[];
  pageSize: number;
  exportDate: number;
  requests: URLSearchParams[];
  omitFlag?: boolean;
  answer?: () => Response;
}

function fakeLayer(features: Feature[]): FakeLayer & { fetch: SourceFetch } {
  const layer: FakeLayer = { features, pageSize: 2, exportDate: 1790294400000, requests: [] };
  const fetch: SourceFetch = async (url) => {
    expect(url.startsWith(`${LAYER_URL}/query?`)).toBe(true);
    const params = new URL(url).searchParams;
    layer.requests.push(params);
    if (layer.answer !== undefined) return layer.answer();
    if (params.has('outStatistics')) {
      const ramsey = { CO_CODE: '27123', n: layer.features.length, exp: layer.exportDate };
      const anoka = { CO_CODE: '27003', n: 0, exp: 0 };
      return Response.json({ features: [{ attributes: ramsey }, { attributes: anoka }] });
    }
    const after = Number(/^OBJECTID > (\d+)$/.exec(params.get('where') as string)?.[1]);
    const limit = Math.min(Number(params.get('resultRecordCount')), layer.pageSize);
    const rest = layer.features.filter((feature) => (feature.attributes.OBJECTID as number) > after);
    const exceededTransferLimit = layer.omitFlag ? undefined : rest.length > limit;
    return Response.json({ features: rest.slice(0, limit), exceededTransferLimit });
  };
  return Object.assign(layer, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, now: string, cursor: string | null, queries = 900): IngestContext {
  return { db, fetch, now, cursor, firstLoad: cursor === null, budget: { deadline: Date.now() + 60_000, queriesLeft: queries } };
}

async function rows<T = Record<string, unknown>>(db: D1Database, sql: string): Promise<T[]> {
  return (await db.prepare(sql).all<T>()).results;
}

describe('metrogis-parcels', () => {
  it('checks weekly and asks for the fields it stores', () => {
    expect(metrogisParcels).toMatchObject({ id: 'metrogis-parcels', intervalHours: 168 });
    expect(PAGE_ROWS).toBeLessThanOrEqual(2000);
    expect(OUT_FIELDS).toContain('STATE_PIN');
  });

  it('loads every parcel, normalized, with provenance, names and sales', async () => {
    const db = createTestDb();
    const layer = fakeLayer([
      parcel(1),
      parcel(2, {
        ANUMBER: null,
        SUB_TYPE1: 'Unit',
        SUB_ID1: '4',
        SALE_DATE: 33197788800000,
        ACRES_DEED: 0,
        OWNER_NAME: ' ',
        TAX_NAME: null,
      }),
      parcel(3, { SALE_DATE: null }),
    ]);
    const result = await ingestMetrogisParcels(context(db, layer.fetch, NOW, null));
    expect(result.done).toBe(true);
    expect(result.rowsChanged).toBe(3);
    expect(JSON.parse(result.cursor as string)).toEqual({ fingerprint: expect.stringContaining('27123') });
    const [page] = layer.requests.slice(1);
    expect(Object.fromEntries(page)).toMatchObject({ where: 'OBJECTID > 0', orderByFields: 'OBJECTID', outSR: '4326', f: 'json' });
    expect(page.get('resultRecordCount')).toBe(String(PAGE_ROWS));
    expect(layer.requests.map((p) => p.get('where'))).toEqual(['1=1', 'OBJECTID > 0', 'OBJECTID > 2']);

    const [first] = await rows(db, "SELECT * FROM parcels WHERE source_record_id = '27123-000000000001'");
    expect(first).toMatchObject({
      source_id: 'metrogis-parcels',
      fetched_at: NOW,
      source_as_of: '2026-09-25',
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
      state_pin: '27123-000000000001',
      county_pin: '000000000001',
      county_fips: '27123',
      county_name: 'Ramsey',
      city_name: 'Sampleton',
      address: '100 Example Road East',
      address_norm: '100 EXAMPLE RD E|SAMPLETON',
      zip: '55100',
      owner_name: 'EXAMPLE HOLDINGS LLC',
      owner_address: '1 FAKE AVE S, SAMPLETON MN 55100-0001',
      taxpayer_name: 'JANE Q SAMPLE',
      taxpayer_address: '1 FAKE AVE S, SAMPLETON MN 55100-0001',
      emv_land_cents: 10000000,
      emv_total_cents: 50000000,
      total_tax_cents: 900000,
      tax_year: 2026,
      homestead: 'No',
      use_class: '4A APARTMENT 4 OR MORE UNITS',
      year_built: 1982,
      fin_sq_ft: null,
      num_units: 8,
      acres: 0.53,
      sale_date: '2020-01-01',
      sale_value_cents: 25000000,
      legal: 'FICTIONAL GARDEN LOTS LOT 1',
      lot: '1',
      block: null,
      school_dst: '01-0000',
      lat: 44.9,
      lon: -93,
    });
    expect(first.content_hash).toMatch(/^[0-9a-f]{16}$/);

    const [second] = await rows(db, "SELECT * FROM parcels WHERE source_record_id = '27123-000000000002'");
    expect(second).toMatchObject({
      address: 'Example Road East Unit 4',
      address_norm: null,
      sale_date: null,
      acres: 0.53,
      owner_name: null,
    });

    expect(await rows(db, 'SELECT state_pin, sale_date, sale_value_cents, source_as_of FROM parcel_sales ORDER BY state_pin')).toEqual([
      { state_pin: '27123-000000000001', sale_date: '2020-01-01', sale_value_cents: 25000000, source_as_of: '2026-09-25' },
    ]);
    expect(
      await rows(
        db,
        "SELECT name, name_norm, entity_kind, role, shared_key, source_as_of FROM people_index WHERE shared_key = '27123-000000000001' ORDER BY role",
      ),
    ).toEqual([
      {
        name: 'EXAMPLE HOLDINGS LLC',
        name_norm: 'EXAMPLE HOLDINGS',
        entity_kind: 'business',
        role: 'parcel_owner',
        shared_key: '27123-000000000001',
        source_as_of: '2026-09-25',
      },
      {
        name: 'JANE Q SAMPLE',
        name_norm: 'JANE Q SAMPLE',
        entity_kind: 'unknown',
        role: 'parcel_taxpayer',
        shared_key: '27123-000000000001',
        source_as_of: '2026-09-25',
      },
    ]);
    expect(await rows(db, "SELECT role FROM people_index WHERE shared_key = '27123-000000000002'")).toEqual([]);
  });

  it('does nothing but the check when the layer is unchanged', async () => {
    const db = createTestDb();
    const layer = fakeLayer([parcel(1)]);
    const first = await ingestMetrogisParcels(context(db, layer.fetch, NOW, null));
    layer.requests = [];
    const second = await ingestMetrogisParcels(context(db, layer.fetch, LATER, first.cursor));
    expect(second).toEqual({ done: true, cursor: first.cursor, rowsChanged: 0 });
    expect(layer.requests).toHaveLength(1);
    expect(await rows(db, 'SELECT fetched_at FROM parcels')).toEqual([{ fetched_at: NOW }]);
  });

  it('pauses when the budget runs out and resumes from the last OBJECTID', async () => {
    const db = createTestDb();
    const layer = fakeLayer([parcel(1), parcel(2), parcel(3)]);
    const paused = await ingestMetrogisParcels(context(db, layer.fetch, NOW, null, 1));
    expect(paused.done).toBe(false);
    expect(JSON.parse(paused.cursor as string)).toMatchObject({ passStartedAt: NOW, lastObjectId: 2 });
    expect(await rows(db, 'SELECT state_pin FROM parcels')).toHaveLength(2);

    layer.requests = [];
    const resumed = await ingestMetrogisParcels(context(db, layer.fetch, '2026-12-06T16:00:00Z', paused.cursor));
    expect(resumed.done).toBe(true);
    expect(layer.requests.map((p) => p.get('where'))).toEqual(['OBJECTID > 2']);
    expect(await rows(db, 'SELECT state_pin FROM parcels WHERE removed_at IS NULL')).toHaveLength(3);
  });

  it('pauses before marking removals when the pages used the budget', async () => {
    const db = createTestDb();
    const layer = fakeLayer([parcel(1)]);
    const paused = await ingestMetrogisParcels(context(db, layer.fetch, NOW, null, 1));
    expect(paused.done).toBe(false);
    expect(JSON.parse(paused.cursor as string)).toMatchObject({ lastObjectId: 1 });
    const resumed = await ingestMetrogisParcels(context(db, layer.fetch, NOW, paused.cursor));
    expect(resumed.done).toBe(true);
  });

  it('pauses before the first page when no budget is left', async () => {
    const layer = fakeLayer([parcel(1)]);
    const result = await ingestMetrogisParcels(context(createTestDb(), layer.fetch, NOW, null, 0));
    expect(result.done).toBe(false);
    expect(JSON.parse(result.cursor as string)).toMatchObject({ passStartedAt: NOW, lastObjectId: 0 });
  });

  it('records changes, new sales and removals on a new export', async () => {
    const db = createTestDb();
    const layer = fakeLayer([parcel(1), parcel(2), parcel(3)]);
    const first = await ingestMetrogisParcels(context(db, layer.fetch, NOW, null));

    layer.features = [parcel(1), parcel(2, { OWNER_NAME: 'NEW OWNER INC', SALE_DATE: 1793404800000, SALE_VALUE: 600000 })];
    layer.exportDate += 1;
    const second = await ingestMetrogisParcels(context(db, layer.fetch, LATER, first.cursor));
    expect(second.done).toBe(true);
    expect(second.rowsChanged).toBe(2);

    const parcels = await rows(db, 'SELECT state_pin, fetched_at, changed_at, removed_at, owner_name FROM parcels ORDER BY state_pin');
    expect(parcels).toEqual([
      { state_pin: '27123-000000000001', fetched_at: LATER, changed_at: NOW, removed_at: null, owner_name: 'EXAMPLE HOLDINGS LLC' },
      { state_pin: '27123-000000000002', fetched_at: LATER, changed_at: LATER, removed_at: null, owner_name: 'NEW OWNER INC' },
      { state_pin: '27123-000000000003', fetched_at: NOW, changed_at: NOW, removed_at: LATER, owner_name: 'EXAMPLE HOLDINGS LLC' },
    ]);
    expect(
      await rows(db, "SELECT sale_date, sale_value_cents FROM parcel_sales WHERE state_pin = '27123-000000000002' ORDER BY sale_date"),
    ).toEqual([
      { sale_date: '2020-01-01', sale_value_cents: 25000000 },
      { sale_date: '2026-10-31', sale_value_cents: 60000000 },
    ]);
    expect(
      await rows(db, "SELECT name, removed_at FROM people_index WHERE shared_key = '27123-000000000002' AND role = 'parcel_owner'"),
    ).toEqual([{ name: 'NEW OWNER INC', removed_at: null }]);
    expect(await rows(db, "SELECT removed_at FROM people_index WHERE shared_key = '27123-000000000003'")).toEqual([
      { removed_at: LATER },
      { removed_at: LATER },
    ]);

    layer.features = [parcel(1), parcel(2, { OWNER_NAME: 'NEW OWNER INC', SALE_DATE: 1793404800000, SALE_VALUE: 600000 }), parcel(3)];
    layer.exportDate += 1;
    await ingestMetrogisParcels(context(db, layer.fetch, '2026-12-20T15:00:00Z', second.cursor));
    expect(await rows(db, "SELECT removed_at FROM parcels WHERE state_pin = '27123-000000000003'")).toEqual([{ removed_at: null }]);
    expect(await rows(db, "SELECT role, removed_at FROM people_index WHERE shared_key = '27123-000000000003' ORDER BY role")).toEqual([
      { role: 'parcel_owner', removed_at: null },
      { role: 'parcel_taxpayer', removed_at: null },
    ]);
  });

  it('updates a sale value only with a new non-null value', async () => {
    const db = createTestDb();
    const layer = fakeLayer([parcel(1)]);
    const first = await ingestMetrogisParcels(context(db, layer.fetch, NOW, null));
    layer.features = [parcel(1, { SALE_VALUE: null })];
    layer.exportDate += 1;
    const second = await ingestMetrogisParcels(context(db, layer.fetch, LATER, first.cursor));
    expect(await rows(db, 'SELECT sale_value_cents, source_as_of FROM parcel_sales')).toEqual([
      { sale_value_cents: 25000000, source_as_of: '2026-09-25' },
    ]);
    layer.features = [parcel(1, { SALE_VALUE: 260000 })];
    layer.exportDate += 1;
    await ingestMetrogisParcels(context(db, layer.fetch, '2026-12-20T15:00:00Z', second.cursor));
    expect(await rows(db, 'SELECT sale_value_cents FROM parcel_sales')).toEqual([{ sale_value_cents: 26000000 }]);
  });

  it('fails with a named error instead of guessing', async () => {
    const run = (layer: ReturnType<typeof fakeLayer>) => ingestMetrogisParcels(context(createTestDb(), layer.fetch, NOW, null));
    const withAnswer = (answer: () => Response) => Object.assign(fakeLayer([parcel(1)]), { answer });
    await expect(run(withAnswer(() => new Response('down', { status: 503 })))).rejects.toThrow('metrogis-parcels: query answered HTTP 503');
    await expect(run(withAnswer(() => Response.json({ error: { code: 400, message: 'Invalid query' } })))).rejects.toThrow(
      'metrogis-parcels: query failed: Invalid query',
    );
    await expect(run(withAnswer(() => Response.json({ error: { code: 500 } })))).rejects.toThrow('query failed: {"code":500}');
    await expect(run(withAnswer(() => Response.json({})))).rejects.toThrow('metrogis-parcels: query answer has no features');
    await expect(run(fakeLayer([]))).rejects.toThrow('the layer returned no parcels');
    await expect(run(fakeLayer([parcel(1, { STATE_PIN: null })]))).rejects.toThrow('OBJECTID 1 has no STATE_PIN');
    await expect(run(fakeLayer([parcel(1, { EMV_TOTAL: '5' })]))).rejects.toThrow('27123-000000000001 has a non-numeric EMV_TOTAL "5"');
  });

  it('maps a feature with no geometry and no house number', () => {
    const row = toParcelRow(
      { attributes: parcel(1, { ANUMBER: null, ACRES_DEED: null, ACRES_POLY: null }).attributes as never, geometry: null },
      '2026-12-06',
    );
    expect(row).toMatchObject({ lat: null, lon: null, address_norm: null, acres: null, address: 'Example Road East' });
    expect(toParcelRow(parcel(1, { ANUMBER: 0 }) as never, '2026-12-06').address_norm).toBeNull();
  });

  it('leaves the address empty when the parcel has no street', () => {
    const noStreet = Object.fromEntries(['ANUMBER', 'ST_NAME', 'ST_POS_TYP', 'ST_POS_DIR'].map((field) => [field, null]));
    expect(toParcelRow(parcel(1, { ...noStreet, SUB_TYPE1: 'Unit', SUB_ID1: '4' }) as never, '2026-12-06')).toMatchObject({
      address: null,
      address_norm: null,
    });
  });

  it('pauses between batches inside one page', async () => {
    const db = createTestDb();
    const layer = fakeLayer(Array.from({ length: 161 }, (_, i) => parcel(i + 1)));
    layer.pageSize = PAGE_ROWS;
    const paused = await ingestMetrogisParcels(context(db, layer.fetch, NOW, null, 1));
    expect(paused.done).toBe(false);
    expect(JSON.parse(paused.cursor as string)).toMatchObject({ lastObjectId: 160 });
    const resumed = await ingestMetrogisParcels(context(db, layer.fetch, NOW, paused.cursor));
    expect(resumed.done).toBe(true);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM parcels')).toEqual([{ n: 161 }]);
  });

  it('reads on after a full page even without the more-pages flag', async () => {
    const db = createTestDb();
    const layer = fakeLayer(Array.from({ length: PAGE_ROWS + 1 }, (_, i) => parcel(i + 1)));
    layer.pageSize = PAGE_ROWS;
    layer.omitFlag = true;
    const result = await ingestMetrogisParcels(context(db, layer.fetch, NOW, null));
    expect(result.done).toBe(true);
    expect(layer.requests.map((p) => p.get('where'))).toEqual(['1=1', 'OBJECTID > 0', `OBJECTID > ${PAGE_ROWS}`]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM parcels WHERE removed_at IS NULL')).toEqual([{ n: PAGE_ROWS + 1 }]);
  });

  it('skips and counts a parcel with no PIN, reading on past it', async () => {
    // OBJECTID 126343 as the layer served it on 2026-12-07: an Anoka address point with no PIN at all.
    const noPin: Feature = {
      attributes: {
        ...BASE.attributes,
        OBJECTID: 2,
        PIN: null,
        COUNTY_PIN: null,
        STATE_PIN: null,
        ANUMBER: 23753,
        ST_NAME: 'Vintage',
        ST_POS_TYP: 'Street',
        ST_POS_DIR: 'Northwest',
        CTU_NAME: 'Saint Francis',
        CO_CODE: '27003',
        CO_NAME: 'Anoka',
        OWNER_NAME: null,
        TAX_NAME: null,
      },
      geometry: BASE.geometry,
    };
    const db = createTestDb();
    const layer = fakeLayer([parcel(1), noPin, parcel(3)]);
    const ctx = context(db, layer.fetch, NOW, null);
    expect(await ingestMetrogisParcels(ctx)).toMatchObject({ done: true });
    expect(layer.requests.map((p) => p.get('where'))).toEqual(['1=1', 'OBJECTID > 0', 'OBJECTID > 2']);
    expect(await rows(db, 'SELECT state_pin FROM parcels ORDER BY state_pin')).toEqual([
      { state_pin: '27123-000000000001' },
      { state_pin: '27123-000000000003' },
    ]);
    expect(ctx.skips).toEqual({ checked: 3, skipped: 1, first: 'metrogis-parcels: OBJECTID 2 has no STATE_PIN, COUNTY_PIN or CO_CODE' });
  });

  it('keeps a skipped parcel that still has its PIN, and its names, from being marked removed', async () => {
    const db = createTestDb();
    const layer = fakeLayer([parcel(1), parcel(2), parcel(3)]);
    const first = await ingestMetrogisParcels(context(db, layer.fetch, NOW, null));

    layer.features = [parcel(1), parcel(2, { EMV_TOTAL: 'n/a' }), parcel(3)];
    layer.exportDate += 1;
    const ctx = context(db, layer.fetch, LATER, first.cursor);
    expect(await ingestMetrogisParcels(ctx)).toMatchObject({ done: true });
    expect(ctx.skips).toMatchObject({ skipped: 1, first: 'metrogis-parcels: 27123-000000000002 has a non-numeric EMV_TOTAL "n/a"' });
    expect(await rows(db, 'SELECT state_pin, fetched_at, removed_at FROM parcels ORDER BY state_pin')).toEqual([
      { state_pin: '27123-000000000001', fetched_at: LATER, removed_at: null },
      { state_pin: '27123-000000000002', fetched_at: LATER, removed_at: null },
      { state_pin: '27123-000000000003', fetched_at: LATER, removed_at: null },
    ]);
    expect(await rows(db, "SELECT removed_at FROM people_index WHERE shared_key = '27123-000000000002'")).toEqual([
      { removed_at: null },
      { removed_at: null },
    ]);
  });
});
