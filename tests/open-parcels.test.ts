import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { ingestOpenParcels, LAYER_URL, METRO_FIPS, openParcels } from '../src/ingest/open-parcels.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

type Attributes = Record<string, string | number | null>;
interface Feature {
  attributes: Attributes;
  centroid: { x: number; y: number } | null;
}

const FIXTURE: { features: Feature[] } = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'open-parcels.json'), 'utf8'));
const NOW = '2026-12-06T15:00:00Z';
const LATER = '2026-12-13T15:00:00Z';
const FILTER = "co_code NOT IN ('27003','27019','27037','27053','27123','27139','27163')";

// The fixture's two shapes, moved to St. Louis County, since metro counties are never read from this layer.
function parcel(objectId: number, shape = 0, overrides: Attributes = {}): Feature {
  const base = FIXTURE.features[shape];
  const pin = String(objectId).padStart(9, '0');
  return {
    attributes: {
      ...base.attributes,
      objectid: objectId,
      county_pin: pin,
      state_pin: `27137-${pin}`,
      co_code: '27137',
      co_name: 'St. Louis',
      ...overrides,
    },
    centroid: base.centroid,
  };
}

function fakeLayer(features: Feature[]) {
  const layer = { features, requests: [] as URLSearchParams[] };
  const fetch: SourceFetch = async (url) => {
    expect(url.startsWith(`${LAYER_URL}/query?`)).toBe(true);
    const params = new URL(url).searchParams;
    layer.requests.push(params);
    if (params.has('outStatistics')) {
      return Response.json({ features: [{ attributes: { co_code: '27137', n: layer.features.length, exp: null, maxid: 9 } }] });
    }
    const after = Number(/objectid > (\d+)$/.exec(params.get('where') as string)?.[1]);
    const rest = layer.features.filter((feature) => (feature.attributes.objectid as number) > after);
    return Response.json({ features: rest.slice(0, 2), exceededTransferLimit: rest.length > 2 });
  };
  return Object.assign(layer, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, now: string, cursor: string | null): IngestContext {
  return { db, fetch, now, cursor, firstLoad: cursor === null, budget: { deadline: Date.now() + 60_000, queriesLeft: 900 } };
}

async function rows<T = Record<string, unknown>>(db: D1Database, sql: string): Promise<T[]> {
  return (await db.prepare(sql).all<T>()).results;
}

describe('open-parcels', () => {
  it('checks weekly and leaves out the seven metro counties', () => {
    expect(openParcels).toMatchObject({ id: 'open-parcels', intervalHours: 168 });
    expect(METRO_FIPS).toHaveLength(7);
  });

  it('reads the non-metro counties in lower-case fields with centroids', async () => {
    const db = createTestDb();
    const layer = fakeLayer([parcel(1), parcel(2, 1), parcel(3, 0, { emv_bldg: 0 })]);
    const result = await ingestOpenParcels(context(db, layer.fetch, NOW, null));
    expect(result).toMatchObject({ done: true, rowsChanged: 3 });

    const [stats, page] = layer.requests;
    expect(Object.fromEntries(stats)).toMatchObject({ where: FILTER, groupByFieldsForStatistics: 'co_code' });
    expect(JSON.parse(stats.get('outStatistics') as string).map((s: { onStatisticField: string }) => s.onStatisticField)).toEqual([
      'objectid',
      'exp_date',
      'objectid',
    ]);
    expect(Object.fromEntries(page)).toMatchObject({
      where: `(${FILTER}) AND objectid > 0`,
      orderByFields: 'objectid',
      returnGeometry: 'false',
      returnCentroid: 'true',
      outSR: '4326',
    });
    expect((page.get('outFields') as string).split(',')).toContain('state_pin');
    expect(page.get('outFields')).toBe((page.get('outFields') as string).toLowerCase());
    expect(layer.requests.map((p) => p.get('where'))).toEqual([FILTER, `(${FILTER}) AND objectid > 0`, `(${FILTER}) AND objectid > 2`]);

    const [first] = await rows(db, "SELECT * FROM parcels WHERE state_pin = '27137-000000001'");
    expect(first).toMatchObject({
      source_id: 'open-parcels',
      source_as_of: '2026-01-01',
      county_fips: '27137',
      county_name: 'St. Louis',
      city_name: 'Sampleton',
      address: '123 Example Street North',
      address_norm: '123 EXAMPLE ST N|SAMPLETON',
      owner_name: 'Test Owner Llc',
      taxpayer_address: '1 Fake Rd, Sampleton, MN 55400',
      emv_total_cents: 20000000,
      tax_year: null,
      year_built: 2001,
      fin_sq_ft: null,
      num_units: null,
      acres: 0.25,
      sale_date: '2020-01-01',
      sale_value_cents: 10000000,
      lat: 45,
      lon: -93,
    });

    const [second] = await rows(db, "SELECT * FROM parcels WHERE state_pin = '27137-000000002'");
    expect(second).toMatchObject({
      source_as_of: null,
      address: '45 A Imaginary Avenue Unit 2',
      tax_year: 2026,
      fin_sq_ft: 900,
      num_units: 1,
      sale_date: null,
      sale_value_cents: null,
      lat: 44.95,
      lon: -93.1,
    });

    // A zero value is real; only the fields the compiler zero-fills read 0 as unknown.
    expect(await rows(db, "SELECT emv_bldg_cents FROM parcels WHERE state_pin = '27137-000000003'")).toEqual([{ emv_bldg_cents: 0 }]);
    expect(await rows(db, 'SELECT state_pin, sale_value_cents, source_id FROM parcel_sales ORDER BY state_pin')).toEqual([
      { state_pin: '27137-000000001', sale_value_cents: 10000000, source_id: 'open-parcels' },
      { state_pin: '27137-000000003', sale_value_cents: 10000000, source_id: 'open-parcels' },
    ]);
    expect(await rows(db, "SELECT name, entity_kind, role FROM people_index WHERE shared_key = '27137-000000002' ORDER BY role")).toEqual([
      { name: 'Jane Q Sample', entity_kind: 'unknown', role: 'parcel_owner' },
      { name: 'Jane Q Sample', entity_kind: 'unknown', role: 'parcel_taxpayer' },
    ]);
    expect(await rows(db, "SELECT entity_kind FROM people_index WHERE shared_key = '27137-000000001' AND role = 'parcel_owner'")).toEqual([
      { entity_kind: 'business' },
    ]);
  });

  it('skips an unchanged layer and marks parcels gone from a new release', async () => {
    const db = createTestDb();
    const layer = fakeLayer([parcel(1), parcel(2)]);
    const loaded = await ingestOpenParcels(context(db, layer.fetch, NOW, null));
    const unchanged = await ingestOpenParcels(context(db, layer.fetch, LATER, loaded.cursor));
    expect(unchanged).toMatchObject({ done: true, rowsChanged: 0 });
    expect(layer.requests).toHaveLength(3);

    layer.features = [parcel(1)];
    const next = await ingestOpenParcels(context(db, layer.fetch, LATER, loaded.cursor));
    expect(next).toMatchObject({ done: true, rowsChanged: 1 });
    expect(await rows(db, 'SELECT state_pin, removed_at FROM parcels ORDER BY state_pin')).toEqual([
      { state_pin: '27137-000000001', removed_at: null },
      { state_pin: '27137-000000002', removed_at: LATER },
    ]);
  });

  it('skips and counts a parcel whose state PIN is only the county code, keeping the parcels around it', async () => {
    // objectid 258 as the layer served it on 2026-12-07: Koochiching, state_pin "27071-", no county_pin or address.
    const empty = Object.fromEntries(
      ['anumber', 'st_name', 'st_pos_typ', 'ctu_name', 'zip', 'owner_name', 'tax_name'].map((f) => [f, null]),
    );
    const kooch = parcel(2, 0, { ...empty, state_pin: '27071-', county_pin: null, co_code: '27071', co_name: 'Koochiching' });
    const db = createTestDb();
    const ctx = context(db, fakeLayer([parcel(1), kooch, parcel(3)]).fetch, NOW, null);
    expect(await ingestOpenParcels(ctx)).toMatchObject({ done: true });
    expect(await rows(db, 'SELECT state_pin FROM parcels ORDER BY state_pin')).toEqual([
      { state_pin: '27137-000000001' },
      { state_pin: '27137-000000003' },
    ]);
    expect(ctx.skips).toMatchObject({ skipped: 1, first: 'open-parcels: OBJECTID 2 has no STATE_PIN, COUNTY_PIN or CO_CODE' });
  });
});
