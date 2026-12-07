import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import {
  type Attributes,
  ingestMinneapolisLicenses,
  LAYERS,
  minneapolisLicenses,
  toLiquorLicense,
  toRentalLicense,
} from '../src/ingest/minneapolis-licenses.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

type Layer = { features: { attributes: Attributes }[] };
const FIXTURE: Record<'on_sale_liquor' | 'off_sale_liquor' | 'active_rental_licenses', Layer> = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'minneapolis-licenses.json'), 'utf8'),
);
const NOW = '2026-12-06T15:00:00Z';
const NEXT_DAY = '2026-12-07T15:00:00Z';
const LATER = '2026-12-08T15:00:00Z';
const EDIT_DATE = 1796566054370;

const attributes = (layer: keyof typeof FIXTURE) => FIXTURE[layer].features.map((feature) => ({ ...feature.attributes }));
const liquor = (index: number, overrides: Attributes = {}) => ({ ...attributes('on_sale_liquor')[index], ...overrides });
const rental = (index: number, overrides: Attributes = {}) => ({ ...attributes('active_rental_licenses')[index], ...overrides });

function fakeLayers() {
  const state = {
    features: [attributes('on_sale_liquor'), attributes('off_sale_liquor'), attributes('active_rental_licenses')],
    editDates: [EDIT_DATE, EDIT_DATE, EDIT_DATE] as (number | null)[],
    requests: [] as string[],
    pageRows: 2000,
    flag: true,
    onQuery: (_layer: number) => {},
  };
  const fetch: SourceFetch = async (url) => {
    state.requests.push(url);
    const index = LAYERS.findIndex((layer) => url.startsWith(`${layer.url}?`) || url.startsWith(`${layer.url}/query?`));
    expect(index).not.toBe(-1);
    if (url.endsWith('?f=json')) return Response.json({ editingInfo: { dataLastEditDate: state.editDates[index] } });
    state.onQuery(index);
    const params = new URL(url).searchParams;
    const after = Number((/^OBJECTID > (\d+)$/.exec(params.get('where') as string) as RegExpExecArray)[1]);
    const rest = state.features[index].filter((row) => (row.OBJECTID as number) > after);
    return Response.json({
      features: rest.slice(0, state.pageRows).map((row) => ({ attributes: row })),
      exceededTransferLimit: state.flag && rest.length > state.pageRows,
    });
  };
  return Object.assign(state, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, now: string, cursor: string | null, queriesLeft = 900): IngestContext {
  return { db, fetch, now, cursor, firstLoad: cursor === null, budget: { deadline: Date.now() + 60_000, queriesLeft } };
}

async function rows<T = Record<string, unknown>>(db: D1Database, sql: string): Promise<T[]> {
  return (await db.prepare(sql).all<T>()).results;
}

const queries = (requests: string[]) =>
  requests
    .filter((url) => url.includes('/query?'))
    .map((url) => `${LAYERS.findIndex((layer) => url.startsWith(layer.url))}:${new URL(url).searchParams.get('where')}`);

describe('minneapolis-licenses', () => {
  it('checks the layers daily', () => {
    expect(minneapolisLicenses).toMatchObject({ id: 'minneapolis-licenses', intervalHours: 24 });
  });

  it('maps a liquor license, reading UTC-midnight dates as UTC and others in Central time', () => {
    expect(toLiquorLicense(liquor(0))).toEqual({
      id: 'liquor:LIC900001',
      row: {
        license_number: 'LIC900001',
        agency_id: 'city-minneapolis',
        city_name: 'Minneapolis',
        county_fips: '27053',
        category: 'liquor',
        license_type: 'BLWine',
        license_subtype: 'On Sale',
        name: 'Example Bistro',
        name_norm: 'EXAMPLE BISTRO',
        status: 'active',
        status_raw: 'Approved',
        issued_on: '2026-06-01',
        expires_on: '2027-04-01',
        source_changed_on: '2026-06-02',
        address: '100 EXAMPLE AVE S',
        address_norm: '100 EXAMPLE AVE S|MINNEAPOLIS',
        county_pin: '9902824220001',
        state_pin: '27053-9902824220001',
        units: null,
        details: JSON.stringify({
          endorsements: 'Wine, On Sale, Add Strong Beer; Wine, On Sale, No Entertainment',
          ward: '8',
          neighborhood: 'Sample Field',
        }),
      },
      contacts: [],
    });
    expect(toLiquorLicense(attributes('off_sale_liquor')[0]).row).toMatchObject({
      license_subtype: 'Off Sale',
      status: 'inactive',
      issued_on: '2016-10-04',
      expires_on: '2021-10-01',
      source_changed_on: '2025-05-29',
      name_norm: 'EXAMPLE WINE AND SPIRITS',
    });
    expect(toLiquorLicense(liquor(1)).row).toMatchObject({ status: 'pending', issued_on: null, expires_on: null });
  });

  it('maps odd liquor values and refuses unreadable ones', () => {
    const map = (overrides: Attributes) => toLiquorLicense(liquor(0, overrides)).row;
    expect(
      map({ licenseStatus: 'Revoked', address: 'NICOLLET MALL', apn: '12345', endorsements: null, ward: null, neighborhood: null }),
    ).toMatchObject({ status: 'other', address_norm: null, county_pin: '12345', state_pin: null, details: null });
    expect(map({ licenseStatus: null, address: null, apn: null, licenseName: ' ' })).toMatchObject({
      status: 'other',
      status_raw: null,
      address: null,
      address_norm: null,
      state_pin: null,
      name: null,
      name_norm: null,
    });
    expect(() => map({ issueDate: 'soon' })).toThrow('minneapolis-licenses: LIC900001 has a non-numeric issueDate "soon"');
    expect(() => map({ licenseNumber: ' ' })).toThrow('minneapolis-licenses: OBJECTID 1 has no licenseNumber');
  });

  it('maps a rental license with its owner and applicant and their mailing addresses', () => {
    expect(toRentalLicense(rental(1))).toEqual({
      id: 'rental:LIC900005',
      row: {
        license_number: 'LIC900005',
        agency_id: 'city-minneapolis',
        city_name: 'Minneapolis',
        county_fips: '27053',
        category: 'rental',
        license_type: 'Rental',
        license_subtype: 'CONV',
        name: null,
        name_norm: null,
        status: 'active',
        status_raw: 'Active',
        issued_on: '2019-01-07',
        expires_on: '2027-03-01',
        source_changed_on: null,
        address: '500 ALDRICH AVE N',
        address_norm: '500 ALDRICH AVE N|MINNEAPOLIS',
        county_pin: '9911821240005',
        state_pin: '27053-9911821240005',
        units: 4,
        details: JSON.stringify({
          rental_id: '900005',
          category: 'CONV',
          tier: 'Tier 2',
          milestone: 'Active',
          short_term_rental: 'No',
          ward: '4',
          neighborhood: 'Sample - Bohanon',
          community: 'Camden',
          police_precinct: '4',
        }),
      },
      contacts: [
        {
          role: 'owner',
          name: 'EXAMPLE RENTALS LLC',
          name_norm: 'EXAMPLE RENTALS',
          address: '600 Sample Hwy N, Ste 100, Plymouth, MN 55441',
        },
        { role: 'applicant', name: 'John Sample', name_norm: 'JOHN SAMPLE', address: '600 Sample Hwy N, Ste 100, Plymouth, MN 55441' },
      ],
    });
  });

  it('maps odd rental values and refuses unreadable ones', () => {
    const map = (overrides: Attributes) => toRentalLicense(rental(0, overrides));
    expect(map({ status: 'In Process', issueDate: '2026-12-01', licensedUnits: ' ' }).row).toMatchObject({
      status: 'pending',
      issued_on: '2026-12-01',
      units: null,
    });
    expect(map({ status: 'Hold' }).row).toMatchObject({ status: 'other', status_raw: 'Hold' });
    expect(map({ status: null, expirationDate: null }).row).toMatchObject({ status: 'other', expires_on: null });
    expect(
      map({ applicantName: null, ownerAddress1: null, ownerAddress2: null, ownerCity: null, ownerState: null, ownerZip: null }).contacts,
    ).toEqual([{ role: 'owner', name: 'JANE Q EXAMPLE', name_norm: 'JANE Q EXAMPLE', address: null }]);
    expect(map({ ownerState: null, ownerZip: null, applicantName: null }).contacts).toEqual([
      { role: 'owner', name: 'JANE Q EXAMPLE', name_norm: 'JANE Q EXAMPLE', address: '400 4TH ST NE #1, MINNEAPOLIS' },
    ]);
    expect(() => map({ issueDate: '03/30/2025' })).toThrow('minneapolis-licenses: LIC900004 has an unreadable issueDate "03/30/2025"');
    expect(() => map({ licensedUnits: '4 units' })).toThrow('minneapolis-licenses: LIC900004 has a non-numeric licensedUnits "4 units"');
  });

  it('loads all three layers, with rental contacts and people_index rows, and asks for no phone or email', async () => {
    const db = createTestDb();
    const layers = fakeLayers();
    const result = await ingestMinneapolisLicenses(context(db, layers.fetch, NOW, null));
    expect(result).toEqual({ done: true, cursor: JSON.stringify({ editDates: [EDIT_DATE, EDIT_DATE, EDIT_DATE] }), rowsChanged: 5 });
    expect(queries(layers.requests)).toEqual(['0:OBJECTID > 0', '1:OBJECTID > 0', '2:OBJECTID > 0']);
    const rentalQuery = new URL(layers.requests.find((url) => url.startsWith(`${LAYERS[2].url}/query?`)) as string).searchParams;
    expect(rentalQuery.get('outFields')).not.toMatch(/Phone|Email/);
    expect(Object.fromEntries(rentalQuery)).toMatchObject({
      orderByFields: 'OBJECTID',
      returnGeometry: 'false',
      resultRecordCount: '2000',
    });

    expect(
      await rows(
        db,
        'SELECT source_record_id, category, status, source_as_of, first_seen_at, removed_at FROM business_licenses ORDER BY id',
      ),
    ).toEqual(
      ['liquor:LIC900001', 'liquor:LIC900002', 'liquor:LIC900003', 'rental:LIC900004', 'rental:LIC900005'].map((id, index) => ({
        source_record_id: id,
        category: index < 3 ? 'liquor' : 'rental',
        status: ['active', 'pending', 'inactive', 'active', 'active'][index],
        source_as_of: '2026-12-06T14:07:34Z',
        first_seen_at: NOW,
        removed_at: null,
      })),
    );
    expect(
      await rows(db, 'SELECT business_license_id, source_id, role, name, name_norm, address FROM license_contacts ORDER BY id'),
    ).toEqual([
      {
        business_license_id: 4,
        source_id: 'minneapolis-licenses',
        role: 'owner',
        name: 'JANE Q EXAMPLE',
        name_norm: 'JANE Q EXAMPLE',
        address: '400 4TH ST NE #1, MINNEAPOLIS, MN 55413',
      },
      {
        business_license_id: 4,
        source_id: 'minneapolis-licenses',
        role: 'applicant',
        name: 'JANE Q EXAMPLE',
        name_norm: 'JANE Q EXAMPLE',
        address: '400 4TH ST NE #1, MINNEAPOLIS, MN 55413',
      },
      {
        business_license_id: 5,
        source_id: 'minneapolis-licenses',
        role: 'owner',
        name: 'EXAMPLE RENTALS LLC',
        name_norm: 'EXAMPLE RENTALS',
        address: '600 Sample Hwy N, Ste 100, Plymouth, MN 55441',
      },
      {
        business_license_id: 5,
        source_id: 'minneapolis-licenses',
        role: 'applicant',
        name: 'John Sample',
        name_norm: 'JOHN SAMPLE',
        address: '600 Sample Hwy N, Ste 100, Plymouth, MN 55441',
      },
    ]);
    expect(
      await rows(
        db,
        "SELECT name_norm, entity_kind, role, record_id, shared_key, source_as_of FROM people_index WHERE record_table = 'business_licenses' ORDER BY record_id, id",
      ),
    ).toEqual([
      {
        name_norm: 'EXAMPLE BISTRO',
        entity_kind: 'unknown',
        role: 'business_licensee',
        record_id: 1,
        shared_key: null,
        source_as_of: '2026-12-06T14:07:34Z',
      },
      {
        name_norm: 'SAMPLE TAPROOM',
        entity_kind: 'unknown',
        role: 'business_licensee',
        record_id: 2,
        shared_key: null,
        source_as_of: '2026-12-06T14:07:34Z',
      },
      {
        name_norm: 'EXAMPLE WINE AND SPIRITS',
        entity_kind: 'unknown',
        role: 'business_licensee',
        record_id: 3,
        shared_key: null,
        source_as_of: '2026-12-06T14:07:34Z',
      },
      {
        name_norm: 'JANE Q EXAMPLE',
        entity_kind: 'unknown',
        role: 'license_owner',
        record_id: 4,
        shared_key: null,
        source_as_of: '2026-12-06T14:07:34Z',
      },
      {
        name_norm: 'JANE Q EXAMPLE',
        entity_kind: 'unknown',
        role: 'license_applicant',
        record_id: 4,
        shared_key: null,
        source_as_of: '2026-12-06T14:07:34Z',
      },
      {
        name_norm: 'EXAMPLE RENTALS',
        entity_kind: 'business',
        role: 'license_owner',
        record_id: 5,
        shared_key: null,
        source_as_of: '2026-12-06T14:07:34Z',
      },
      {
        name_norm: 'JOHN SAMPLE',
        entity_kind: 'unknown',
        role: 'license_applicant',
        record_id: 5,
        shared_key: null,
        source_as_of: '2026-12-06T14:07:34Z',
      },
    ]);
  });

  it('skips a day when no layer was republished, then rewrites only changed licenses and their contacts', async () => {
    const db = createTestDb();
    const layers = fakeLayers();
    const loaded = await ingestMinneapolisLicenses(context(db, layers.fetch, NOW, null));

    layers.requests = [];
    const unchanged = await ingestMinneapolisLicenses(context(db, layers.fetch, NEXT_DAY, loaded.cursor));
    expect(unchanged).toEqual({ done: true, cursor: loaded.cursor, rowsChanged: 0 });
    expect(layers.requests).toEqual(LAYERS.map((layer) => `${layer.url}?f=json`));

    layers.editDates[2] = EDIT_DATE + 86_400_000;
    layers.features[2][1].applicantName = 'Joan Sample';
    const republished = await ingestMinneapolisLicenses(context(db, layers.fetch, NEXT_DAY, loaded.cursor));
    expect(republished).toMatchObject({ done: true, rowsChanged: 1 });
    expect(JSON.parse(republished.cursor as string)).toEqual({ editDates: [EDIT_DATE, EDIT_DATE, EDIT_DATE + 86_400_000] });
    expect(await rows(db, 'SELECT source_record_id, changed_at FROM business_licenses WHERE changed_at <> first_seen_at')).toEqual([
      { source_record_id: 'rental:LIC900005', changed_at: NEXT_DAY },
    ]);
    expect(
      await rows(db, 'SELECT business_license_id, role, name FROM license_contacts WHERE business_license_id = 5 ORDER BY id'),
    ).toEqual([
      { business_license_id: 5, role: 'owner', name: 'EXAMPLE RENTALS LLC' },
      { business_license_id: 5, role: 'applicant', name: 'Joan Sample' },
    ]);
    expect(await rows(db, 'SELECT name, first_seen_at FROM people_index WHERE record_id = 5 ORDER BY id')).toEqual([
      { name: 'EXAMPLE RENTALS LLC', first_seen_at: NEXT_DAY },
      { name: 'Joan Sample', first_seen_at: NEXT_DAY },
    ]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM people_index')).toEqual([{ n: 7 }]);
  });

  it('marks a license gone from a republished layer removed, and restores one that returns', async () => {
    const db = createTestDb();
    const layers = fakeLayers();
    const loaded = await ingestMinneapolisLicenses(context(db, layers.fetch, NOW, null));

    layers.features[2] = layers.features[2].slice(1);
    layers.editDates[2] = EDIT_DATE + 1;
    const dropped = await ingestMinneapolisLicenses(context(db, layers.fetch, NEXT_DAY, loaded.cursor));
    expect(dropped).toMatchObject({ done: true, rowsChanged: 1 });
    expect(await rows(db, 'SELECT source_record_id FROM business_licenses WHERE removed_at IS NOT NULL')).toEqual([
      { source_record_id: 'rental:LIC900004' },
    ]);
    expect(await rows(db, 'SELECT role, removed_at FROM people_index WHERE record_id = 4 ORDER BY id')).toEqual([
      { role: 'license_owner', removed_at: NEXT_DAY },
      { role: 'license_applicant', removed_at: NEXT_DAY },
    ]);

    layers.features = fakeLayers().features;
    layers.editDates[2] = EDIT_DATE + 2;
    await ingestMinneapolisLicenses(context(db, layers.fetch, LATER, dropped.cursor));
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM business_licenses WHERE removed_at IS NOT NULL')).toEqual([{ n: 0 }]);
    expect(await rows(db, 'SELECT role, removed_at, first_seen_at FROM people_index WHERE record_id = 4 ORDER BY id')).toEqual([
      { role: 'license_owner', removed_at: null, first_seen_at: LATER },
      { role: 'license_applicant', removed_at: null, first_seen_at: LATER },
    ]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM license_contacts WHERE business_license_id = 4')).toEqual([{ n: 2 }]);
  });

  it('keeps a contact whose name has no letters or digits but leaves it out of people_index', async () => {
    const db = createTestDb();
    const layers = fakeLayers();
    layers.features[2] = [rental(0, { applicantName: '-' })];
    await ingestMinneapolisLicenses(context(db, layers.fetch, NOW, null));
    const people = `SELECT p.role FROM people_index p JOIN business_licenses b ON b.id = p.record_id
      WHERE b.source_record_id = 'rental:LIC900004' ORDER BY p.id`;
    const contacts = `SELECT c.role, c.name, c.name_norm FROM license_contacts c JOIN business_licenses b
      ON b.id = c.business_license_id WHERE b.source_record_id = 'rental:LIC900004' ORDER BY c.id`;
    expect(await rows(db, contacts)).toEqual([
      { role: 'owner', name: expect.any(String), name_norm: expect.any(String) },
      { role: 'applicant', name: '-', name_norm: null },
    ]);
    expect(await rows(db, people)).toEqual([{ role: 'license_owner' }]);
  });

  it('pages each layer while the answer says more rows follow', async () => {
    const db = createTestDb();
    const layers = fakeLayers();
    layers.features[2] = Array.from({ length: 5 }, (_, index) => rental(0, { OBJECTID: index + 1, licenseNumber: `LIC${index + 1}` }));
    layers.pageRows = 2;
    const result = await ingestMinneapolisLicenses(context(db, layers.fetch, NOW, null));
    expect(result).toMatchObject({ done: true, rowsChanged: 8 });
    expect(queries(layers.requests)).toEqual(['0:OBJECTID > 0', '1:OBJECTID > 0', '2:OBJECTID > 0', '2:OBJECTID > 2', '2:OBJECTID > 4']);
  });

  it('reads one more page after a full page that lacks the more-rows flag', async () => {
    const db = createTestDb();
    const layers = fakeLayers();
    layers.features[2] = Array.from({ length: 2001 }, (_, index) => rental(0, { OBJECTID: index + 1, licenseNumber: `LIC${index + 1}` }));
    layers.flag = false;
    const result = await ingestMinneapolisLicenses(context(db, layers.fetch, NOW, null));
    expect(result).toMatchObject({ done: true, rowsChanged: 2004 });
    expect(queries(layers.requests)).toEqual(['0:OBJECTID > 0', '1:OBJECTID > 0', '2:OBJECTID > 0', '2:OBJECTID > 2000']);
  });

  it('pauses when the budget runs out, between pages and between chunks, and resumes after the last license written', async () => {
    const db = createTestDb();
    const layers = fakeLayers();
    layers.features[2] = Array.from({ length: 100 }, (_, index) =>
      rental(index % 2, { OBJECTID: index + 1, licenseNumber: `LIC${index + 1}` }),
    );
    const paused = await ingestMinneapolisLicenses(context(db, layers.fetch, NOW, null, 0));
    expect(paused).toMatchObject({ done: false, rowsChanged: 0 });
    expect(JSON.parse(paused.cursor as string)).toEqual({
      editDates: null,
      pass: { startedAt: NOW, editDates: [EDIT_DATE, EDIT_DATE, EDIT_DATE], layer: 0, afterId: 0, seen: [0, 0, 0] },
    });

    const liquorDone = await ingestMinneapolisLicenses(context(db, layers.fetch, NOW, paused.cursor, 3));
    expect(liquorDone).toMatchObject({ done: false, rowsChanged: 73 });
    expect(JSON.parse(liquorDone.cursor as string).pass).toMatchObject({ layer: 2, afterId: 70, seen: [2, 1, 70] });

    layers.requests = [];
    const finished = await ingestMinneapolisLicenses(context(db, layers.fetch, NOW, liquorDone.cursor, 2));
    expect(finished).toMatchObject({ done: true, rowsChanged: 30 });
    expect(queries(layers.requests)).toEqual(['2:OBJECTID > 70']);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM business_licenses WHERE removed_at IS NULL')).toEqual([{ n: 103 }]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM license_contacts')).toEqual([{ n: 200 }]);
  });

  it('pauses before marking removals when the budget is spent', async () => {
    const db = createTestDb();
    const layers = fakeLayers();
    const paused = await ingestMinneapolisLicenses(context(db, layers.fetch, NOW, null, 3));
    expect(paused).toMatchObject({ done: false, rowsChanged: 5 });
    expect(JSON.parse(paused.cursor as string).pass).toMatchObject({ layer: 3, seen: [2, 1, 2] });
    const finished = await ingestMinneapolisLicenses(context(db, layers.fetch, NOW, paused.cursor, 1));
    expect(finished).toMatchObject({ done: true, rowsChanged: 0 });
  });

  it('restarts the pass when a layer is republished during it, and marks nothing removed', async () => {
    const db = createTestDb();
    const layers = fakeLayers();
    layers.onQuery = (index) => {
      if (index === 2) layers.editDates[0] = EDIT_DATE + 5;
    };
    const restarted = await ingestMinneapolisLicenses(context(db, layers.fetch, NOW, null));
    expect(restarted).toMatchObject({ done: false, rowsChanged: 5 });
    expect(JSON.parse(restarted.cursor as string).pass).toEqual({
      startedAt: NOW,
      editDates: [EDIT_DATE + 5, EDIT_DATE, EDIT_DATE],
      layer: 0,
      afterId: 0,
      seen: [0, 0, 0],
    });
    layers.onQuery = () => {};
    const finished = await ingestMinneapolisLicenses(context(db, layers.fetch, NEXT_DAY, restarted.cursor));
    expect(finished).toMatchObject({ done: true, rowsChanged: 0 });
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM business_licenses WHERE removed_at IS NULL')).toEqual([{ n: 5 }]);
  });

  it('reads every layer each day when a layer gives no edit date', async () => {
    const db = createTestDb();
    const layers = fakeLayers();
    layers.editDates[1] = null;
    const loaded = await ingestMinneapolisLicenses(context(db, layers.fetch, NOW, null));
    expect(JSON.parse(loaded.cursor as string)).toEqual({ editDates: [EDIT_DATE, null, EDIT_DATE] });
    expect(await rows(db, "SELECT source_as_of FROM business_licenses WHERE source_record_id = 'liquor:LIC900003'")).toEqual([
      { source_as_of: null },
    ]);
    layers.requests = [];
    const again = await ingestMinneapolisLicenses(context(db, layers.fetch, NEXT_DAY, loaded.cursor));
    expect(again).toMatchObject({ done: true, rowsChanged: 0 });
    expect(queries(layers.requests)).toHaveLength(3);
  });

  it('fails with a named error instead of guessing', async () => {
    const db = createTestDb();
    const answer =
      (body: unknown, status = 200): SourceFetch =>
      async (url) =>
        url.endsWith('?f=json') ? Response.json({ editingInfo: { dataLastEditDate: EDIT_DATE } }) : Response.json(body, { status });
    const run = (fetch: SourceFetch) => ingestMinneapolisLicenses(context(db, fetch, NOW, null));
    const query = `${LAYERS[0].url} query`;
    await expect(run(answer({}, 503))).rejects.toThrow(`minneapolis-licenses: ${query} answered HTTP 503`);
    await expect(run(answer({ error: { message: 'Invalid query' } }))).rejects.toThrow(
      `minneapolis-licenses: ${query} failed: Invalid query`,
    );
    await expect(run(answer({ error: { code: 400 } }))).rejects.toThrow(`${query} failed: {"code":400}`);
    await expect(run(answer({}))).rejects.toThrow(`minneapolis-licenses: ${query} answer has no features`);
    await expect(run(answer({ features: [] }))).rejects.toThrow(
      `minneapolis-licenses: ${LAYERS[0].url} returned no licenses; refusing to treat them as removed`,
    );
    await expect(run(async () => new Response('', { status: 500 }))).rejects.toThrow(
      `minneapolis-licenses: ${LAYERS[0].url} info answered HTTP 500`,
    );
    const layers = fakeLayers();
    layers.features[1] = [];
    await expect(ingestMinneapolisLicenses(context(db, layers.fetch, NOW, null))).rejects.toThrow(`${LAYERS[1].url} returned no licenses`);
  });
});
