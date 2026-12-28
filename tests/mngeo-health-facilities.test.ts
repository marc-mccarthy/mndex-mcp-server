import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import {
  type Attributes,
  ingestMngeoHealthFacilities,
  LAYER_URLS,
  mngeoHealthFacilities,
  toFacility,
} from '../src/ingest/mngeo-health-facilities.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

type Layer = { features: { attributes: Attributes }[] };
const FIXTURE: { hospitals: Layer; nursingBoarding: Layer } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'mngeo-health-facilities.json'), 'utf8'),
);
const NOW = '2026-12-07T15:00:00Z';
const NEXT = '2026-12-07T16:00:00Z';
const LATER = '2027-01-07T15:00:00Z';

const attributes = (layer: Layer) => layer.features.map((feature) => ({ ...feature.attributes }));
const hospital = (index: number, overrides: Attributes = {}) => ({ ...attributes(FIXTURE.hospitals)[index], ...overrides });

function fakeLayers(hospitals = attributes(FIXTURE.hospitals), nursing = attributes(FIXTURE.nursingBoarding)) {
  const state = {
    layers: [hospitals, nursing],
    requests: [] as string[],
    answers: [null, null] as (Response | null)[],
  };
  const fetch: SourceFetch = async (url) => {
    state.requests.push(url);
    const index = LAYER_URLS.findIndex((layer) => url.startsWith(`${layer}/query?`));
    expect(index).toBeGreaterThanOrEqual(0);
    const params = new URL(url).searchParams;
    expect(params.get('where')).toBe('1=1');
    expect(params.get('f')).toBe('json');
    const answer = state.answers[index];
    if (answer !== null) return answer;
    return Response.json({ features: state.layers[index].map((row) => ({ attributes: row })), exceededTransferLimit: false });
  };
  return Object.assign(state, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, now: string, cursor: string | null, queriesLeft = 900): IngestContext {
  return { db, fetch, now, cursor, firstLoad: cursor === null, budget: { deadline: Date.now() + 60_000, queriesLeft } };
}

async function rows<T = Record<string, unknown>>(db: D1Database, sql: string): Promise<T[]> {
  return (await db.prepare(sql).all<T>()).results;
}

describe('mngeo-health-facilities', () => {
  it('refreshes monthly', () => {
    expect(mngeoHealthFacilities).toMatchObject({ id: 'mngeo-health-facilities', intervalHours: 720 });
  });

  it('maps a facility, keyed on hfid and provider type', () => {
    expect(toFacility(hospital(1))).toEqual({
      id: '9001:ORGAN PROCUREMENT',
      row: {
        category: 'health_facility',
        license_type: 'ORGAN PROCUREMENT',
        name: 'EXAMPLE GENERAL HOSPITAL',
        name_norm: 'EXAMPLE GENERAL HOSPITAL',
        entity_form: 'NONPROFIT CORPORATION',
        status: 'active',
        address: '100 EXAMPLE STREET',
        address_norm: '100 EXAMPLE ST|SAMPLETON',
        city_name: 'SAMPLETON',
        zip: '55100',
        business_ref: '9001',
      },
      administrator: 'LEE SAMPLE',
    });
  });

  it('leaves blank fields null and gives no address key without a house number', () => {
    const facility = toFacility(hospital(0, { name: ' ', address: 'PO BOX 12', city: null, zip: null, adminstrator: null }));
    expect(facility.row).toMatchObject({ name: null, name_norm: null, address: 'PO BOX 12', address_norm: null, zip: null });
    expect(facility.administrator).toBeNull();
    expect(toFacility(hospital(0, { address: null })).row.address_norm).toBeNull();
  });

  it('refuses a row without a whole-number hfid or a provider type', () => {
    expect(() => toFacility(hospital(0, { hfid: '9001' }))).toThrow('objectid 1 has no whole-number hfid ("9001")');
    expect(() => toFacility(hospital(0, { provider_type: ' ' }))).toThrow('hfid 9001 has no provider_type');
  });

  it('stores both layers with administrators as contacts and in people_index', async () => {
    const db = createTestDb();
    const layers = fakeLayers();
    const result = await ingestMngeoHealthFacilities(context(db, layers.fetch, NOW, null));
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 4 });
    expect(layers.requests).toHaveLength(2);
    expect(
      await rows(
        db,
        'SELECT source_record_id, category, license_type, entity_form, status, business_ref, removed_at FROM business_licenses ORDER BY id',
      ),
    ).toEqual([
      {
        source_record_id: '9001:HOSPITAL',
        category: 'health_facility',
        license_type: 'HOSPITAL',
        entity_form: 'NONPROFIT CORPORATION',
        status: 'active',
        business_ref: '9001',
        removed_at: null,
      },
      {
        source_record_id: '9001:ORGAN PROCUREMENT',
        category: 'health_facility',
        license_type: 'ORGAN PROCUREMENT',
        entity_form: 'NONPROFIT CORPORATION',
        status: 'active',
        business_ref: '9001',
        removed_at: null,
      },
      {
        source_record_id: '9002:SKILLED NURSING FACILITY/NURSING FACILIT',
        category: 'health_facility',
        license_type: 'SKILLED NURSING FACILITY/NURSING FACILIT',
        entity_form: 'CORPORATION',
        status: 'active',
        business_ref: '9002',
        removed_at: null,
      },
      {
        source_record_id: '9003:BOARDING CARE HOME',
        category: 'health_facility',
        license_type: 'BOARDING CARE HOME',
        entity_form: 'LIMITED LIABILITY COMPANY',
        status: 'active',
        business_ref: '9003',
        removed_at: null,
      },
    ]);
    expect(await rows(db, 'SELECT role, role_raw, name, name_norm, address FROM license_contacts ORDER BY id')).toEqual([
      { role: 'administrator', role_raw: null, name: 'PAT EXAMPLE', name_norm: 'PAT EXAMPLE', address: null },
      { role: 'administrator', role_raw: null, name: 'LEE SAMPLE', name_norm: 'LEE SAMPLE', address: null },
      { role: 'administrator', role_raw: null, name: 'JORDAN TEST', name_norm: 'JORDAN TEST', address: null },
      { role: 'administrator', role_raw: null, name: 'CASEY DEMO', name_norm: 'CASEY DEMO', address: null },
    ]);
    expect(
      await rows(
        db,
        `SELECT name, entity_kind, role, source_id FROM people_index WHERE name = 'CASEY DEMO' OR role = 'facility' ORDER BY id`,
      ),
    ).toEqual([
      { name: 'EXAMPLE GENERAL HOSPITAL', entity_kind: 'unknown', role: 'facility', source_id: 'mngeo-health-facilities' },
      { name: 'EXAMPLE GENERAL HOSPITAL', entity_kind: 'unknown', role: 'facility', source_id: 'mngeo-health-facilities' },
      { name: 'SAMPLE LAKES CARE CENTER', entity_kind: 'unknown', role: 'facility', source_id: 'mngeo-health-facilities' },
      { name: 'EXAMPLE BOARDING CARE HOME', entity_kind: 'unknown', role: 'facility', source_id: 'mngeo-health-facilities' },
      { name: 'CASEY DEMO', entity_kind: 'person', role: 'facility_administrator', source_id: 'mngeo-health-facilities' },
    ]);
  });

  it('marks a business-named facility as a business and skips a missing name or administrator', async () => {
    const db = createTestDb();
    const layers = fakeLayers([hospital(0, { name: 'EXAMPLE CARE LLC' }), hospital(1, { name: null, adminstrator: ' ' })], []);
    layers.answers[1] = Response.json({ features: [{ attributes: attributes(FIXTURE.nursingBoarding)[0] }] });
    await ingestMngeoHealthFacilities(context(db, layers.fetch, NOW, null));
    expect(await rows(db, 'SELECT name, entity_kind, role FROM people_index ORDER BY id')).toEqual([
      { name: 'EXAMPLE CARE LLC', entity_kind: 'business', role: 'facility' },
      { name: 'PAT EXAMPLE', entity_kind: 'person', role: 'facility_administrator' },
      { name: 'SAMPLE LAKES CARE CENTER', entity_kind: 'unknown', role: 'facility' },
      { name: 'JORDAN TEST', entity_kind: 'person', role: 'facility_administrator' },
    ]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM license_contacts')).toEqual([{ n: 2 }]);
  });

  it('changes nothing on a rerun and replaces a changed administrator', async () => {
    const db = createTestDb();
    await ingestMngeoHealthFacilities(context(db, fakeLayers().fetch, NOW, null));
    expect(await ingestMngeoHealthFacilities(context(db, fakeLayers().fetch, NEXT, null))).toEqual({
      done: true,
      cursor: null,
      rowsChanged: 0,
    });
    expect(await rows(db, 'SELECT DISTINCT first_seen_at FROM people_index')).toEqual([{ first_seen_at: NOW }]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM license_contacts')).toEqual([{ n: 4 }]);
    const changed = fakeLayers([hospital(0, { adminstrator: 'NEW ADMIN' }), hospital(1)]);
    expect(await ingestMngeoHealthFacilities(context(db, changed.fetch, LATER, null))).toEqual({
      done: true,
      cursor: null,
      rowsChanged: 1,
    });
    expect(await rows(db, `SELECT source_record_id, first_seen_at, changed_at FROM business_licenses ORDER BY id LIMIT 2`)).toEqual([
      { source_record_id: '9001:HOSPITAL', first_seen_at: NOW, changed_at: LATER },
      { source_record_id: '9001:ORGAN PROCUREMENT', first_seen_at: NOW, changed_at: NOW },
    ]);
    expect(await rows(db, `SELECT name FROM license_contacts WHERE name IN ('PAT EXAMPLE', 'NEW ADMIN')`)).toEqual([{ name: 'NEW ADMIN' }]);
    expect(await rows(db, `SELECT COUNT(*) AS n FROM people_index WHERE name IN ('PAT EXAMPLE', 'NEW ADMIN')`)).toEqual([{ n: 1 }]);
  });

  it('marks a dropped facility removed and brings it back when it returns', async () => {
    const db = createTestDb();
    await ingestMngeoHealthFacilities(context(db, fakeLayers().fetch, NOW, null));
    const dropped = fakeLayers([hospital(0)]);
    expect(await ingestMngeoHealthFacilities(context(db, dropped.fetch, LATER, null))).toEqual({
      done: true,
      cursor: null,
      rowsChanged: 1,
    });
    expect(await rows(db, 'SELECT source_record_id, removed_at FROM business_licenses WHERE removed_at IS NOT NULL')).toEqual([
      { source_record_id: '9001:ORGAN PROCUREMENT', removed_at: LATER },
    ]);
    expect(await rows(db, 'SELECT name, role FROM people_index WHERE removed_at IS NOT NULL ORDER BY id')).toEqual([
      { name: 'EXAMPLE GENERAL HOSPITAL', role: 'facility' },
      { name: 'LEE SAMPLE', role: 'facility_administrator' },
    ]);
    await ingestMngeoHealthFacilities(context(db, fakeLayers().fetch, '2027-02-07T15:00:00Z', null));
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM business_licenses WHERE removed_at IS NOT NULL')).toEqual([{ n: 0 }]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM people_index WHERE removed_at IS NOT NULL')).toEqual([{ n: 0 }]);
  });

  it('keeps a facility whose provider type went blank from being marked removed, as its hfid is still listed', async () => {
    const db = createTestDb();
    await ingestMngeoHealthFacilities(context(db, fakeLayers().fetch, NOW, null));
    const ctx = context(db, fakeLayers([hospital(0), hospital(1, { provider_type: ' ' })]).fetch, LATER, null);
    expect(await ingestMngeoHealthFacilities(ctx)).toMatchObject({ done: true });
    expect(ctx.skips).toMatchObject({ skipped: 1, first: 'mngeo-health-facilities: hfid 9001 has no provider_type' });
    expect(await rows(db, "SELECT source_record_id, removed_at FROM business_licenses WHERE business_ref = '9001' ORDER BY 1")).toEqual([
      { source_record_id: '9001:HOSPITAL', removed_at: null },
      { source_record_id: '9001:ORGAN PROCUREMENT', removed_at: null },
    ]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM people_index WHERE removed_at IS NOT NULL')).toEqual([{ n: 0 }]);
  });

  it('sets state_pin when exactly one live parcel has the address', async () => {
    const db = createTestDb();
    await db
      .prepare(`INSERT INTO parcels (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at, state_pin,
        county_pin, county_fips, address_norm) VALUES ('open-parcels', 'p1', ?1, 'h', ?1, ?1, '27999-1', '1', '27999', ?2)`)
      .bind(NOW, '200 SAMPLE AVE NW|TESTVILLE')
      .run();
    await ingestMngeoHealthFacilities(context(db, fakeLayers().fetch, NOW, null));
    expect(await rows(db, 'SELECT source_record_id FROM business_licenses WHERE state_pin IS NOT NULL')).toEqual([
      { source_record_id: '9002:SKILLED NURSING FACILITY/NURSING FACILIT' },
    ]);
  });

  it('links an unchanged facility to a parcel that loads later, and unlinks it when the parcel goes, without moving changed_at', async () => {
    const db = createTestDb();
    await ingestMngeoHealthFacilities(context(db, fakeLayers().fetch, NOW, null));
    const facility = "SELECT state_pin, fetched_at, changed_at FROM business_licenses WHERE source_record_id LIKE '9002:%'";
    expect(await rows(db, facility)).toEqual([{ state_pin: null, fetched_at: NOW, changed_at: NOW }]);

    await db
      .prepare(`INSERT INTO parcels (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at, state_pin,
        county_pin, county_fips, address_norm) VALUES ('open-parcels', 'p1', ?1, 'h', ?1, ?1, '27999-1', '1', '27999', ?2)`)
      .bind(NOW, '200 SAMPLE AVE NW|TESTVILLE')
      .run();
    await ingestMngeoHealthFacilities(context(db, fakeLayers().fetch, NEXT, null));
    expect(await rows(db, facility)).toEqual([{ state_pin: '27999-1', fetched_at: NEXT, changed_at: NOW }]);

    await db.prepare('DELETE FROM parcels').run();
    await ingestMngeoHealthFacilities(context(db, fakeLayers().fetch, LATER, null));
    expect(await rows(db, facility)).toEqual([{ state_pin: null, fetched_at: LATER, changed_at: NOW }]);
  });

  it('pauses when the budget runs out and finishes the pass on a later run', async () => {
    const db = createTestDb();
    await ingestMngeoHealthFacilities(context(db, fakeLayers().fetch, NOW, null));
    const dropped = () => fakeLayers([hospital(0)]);
    const none = await ingestMngeoHealthFacilities(context(db, dropped().fetch, LATER, null, 0));
    expect(none).toEqual({ done: false, cursor: JSON.stringify({ startedAt: LATER }), rowsChanged: 0 });
    // One query writes the only batch; none is left to mark removals.
    const written = await ingestMngeoHealthFacilities(context(db, dropped().fetch, LATER, null, 1));
    expect(written).toEqual({ done: false, cursor: JSON.stringify({ startedAt: LATER }), rowsChanged: 0 });
    const resumed = await ingestMngeoHealthFacilities(context(db, dropped().fetch, '2027-01-07T16:00:00Z', written.cursor));
    expect(resumed).toEqual({ done: true, cursor: null, rowsChanged: 1 });
    expect(await rows(db, 'SELECT source_record_id, removed_at FROM business_licenses WHERE removed_at IS NOT NULL')).toEqual([
      { source_record_id: '9001:ORGAN PROCUREMENT', removed_at: '2027-01-07T16:00:00Z' },
    ]);
  });

  it('pauses between write batches', async () => {
    const db = createTestDb();
    const many = Array.from({ length: 41 }, (_, index) => hospital(0, { hfid: 100 + index }));
    const result = await ingestMngeoHealthFacilities(context(db, fakeLayers(many).fetch, NOW, null, 1));
    expect(result).toEqual({ done: false, cursor: JSON.stringify({ startedAt: NOW }), rowsChanged: 40 });
  });

  it('pauses before reading the second layer when the budget is gone', async () => {
    const db = createTestDb();
    const layers = fakeLayers();
    const ctx = context(db, layers.fetch, NOW, null);
    ctx.fetch = async (url) => {
      ctx.budget.queriesLeft = 0;
      return layers.fetch(url);
    };
    expect(await ingestMngeoHealthFacilities(ctx)).toEqual({ done: false, cursor: JSON.stringify({ startedAt: NOW }), rowsChanged: 0 });
    expect(layers.requests).toHaveLength(1);
  });

  it.each([
    ['an HTTP error', new Response('down', { status: 503 }), 'health_facility_hospitals/FeatureServer/0 answered HTTP 503'],
    ['a query error', Response.json({ error: { message: 'Invalid query' } }), 'query failed: Invalid query'],
    ['a query error without a message', Response.json({ error: { code: 400 } }), 'query failed: {"code":400}'],
    ['no features', Response.json({}), 'query answer has no features'],
    ['an empty layer', Response.json({ features: [] }), 'holds no facilities'],
    [
      'a layer past one page',
      Response.json({ features: [{ attributes: hospital(0) }], exceededTransferLimit: true }),
      'holds more than 1999 facilities; read it in pages',
    ],
  ])('fails on %s and writes nothing', async (_label, answer, message) => {
    const db = createTestDb();
    const layers = fakeLayers();
    layers.answers[0] = answer;
    await expect(ingestMngeoHealthFacilities(context(db, layers.fetch, NOW, null))).rejects.toThrow(message);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM business_licenses')).toEqual([{ n: 0 }]);
  });

  it('fails on a full page with no transfer flag', async () => {
    const layers = fakeLayers(Array.from({ length: 2000 }, (_, index) => hospital(0, { hfid: index })));
    await expect(ingestMngeoHealthFacilities(context(createTestDb(), layers.fetch, NOW, null))).rejects.toThrow('read it in pages');
  });

  // Facility 733 as the nursing layer listed it on 2026-12-07, at objectids 299 and 300; the administrator is made up.
  const villas = (objectid: number, overrides: Attributes = {}): Attributes => ({
    objectid,
    hfid: 733,
    name: 'THE VILLAS AT OSSEO LLC',
    address: '501 2ND STREET SE',
    city: 'OSSEO',
    zip: 55369,
    adminstrator: 'JANE SAMPLE',
    license_type: 'For-Profit Limited Liability Company',
    provider_type: 'SKILLED NURSING FACILITY/NURSING FACILIT',
    ...overrides,
  });

  it('stores a facility listed twice with the same details once, skipping nothing', async () => {
    const db = createTestDb();
    const ctx = context(db, fakeLayers([hospital(0)], [villas(299), villas(300)]).fetch, NOW, null);
    expect(await ingestMngeoHealthFacilities(ctx)).toMatchObject({ done: true });
    expect(await rows(db, `SELECT source_record_id FROM business_licenses ORDER BY source_record_id`)).toEqual([
      { source_record_id: '733:SKILLED NURSING FACILITY/NURSING FACILIT' },
      { source_record_id: '9001:HOSPITAL' },
    ]);
    expect(ctx.skips).toEqual({ checked: 3, skipped: 0, first: null });
  });

  it('skips and counts the second listing of a facility whose details differ', async () => {
    const db = createTestDb();
    const nursing = [villas(299), villas(300, { adminstrator: 'JOHN SAMPLE' }), hospital(1)];
    const ctx = context(db, fakeLayers([hospital(0)], nursing).fetch, NOW, null);
    expect(await ingestMngeoHealthFacilities(ctx)).toMatchObject({ done: true });
    expect(await rows(db, `SELECT name FROM license_contacts`)).toEqual(expect.arrayContaining([{ name: 'JANE SAMPLE' }]));
    expect(ctx.skips).toEqual({
      checked: 4,
      skipped: 1,
      first: 'mngeo-health-facilities: facility 733:SKILLED NURSING FACILITY/NURSING FACILIT is listed twice with different details',
    });
  });

  it('fails when most of a layer cannot be read', async () => {
    const layers = fakeLayers([hospital(0)], [villas(299, { hfid: null }), villas(300, { provider_type: ' ' }), villas(301)]);
    await expect(ingestMngeoHealthFacilities(context(createTestDb(), layers.fetch, NOW, null))).rejects.toThrow(
      '2 of 3 records could not be read, more than half; the first: mngeo-health-facilities: objectid 299 has no whole-number hfid ("null")',
    );
  });
});
