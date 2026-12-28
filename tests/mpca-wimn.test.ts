import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { type Attributes, ingestMpcaWimn, LAYER_URL, mpcaWimn, toSite } from '../src/ingest/mpca-wimn.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

const FIXTURE: { sites: { features: { attributes: Attributes }[] } } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'mpca-wimn.json'), 'utf8'),
);
const NOW = '2026-12-06T15:00:00Z';
const NEXT = '2026-12-06T16:00:00Z';
const LATER = '2026-12-13T15:00:00Z';

const sites = () => FIXTURE.sites.features.map((feature) => ({ ...feature.attributes }));
const site = (index: number, overrides: Attributes = {}) => ({ ...sites()[index], ...overrides });

function fakeLayer(features: Attributes[] = sites()) {
  const state = {
    features,
    count: null as number | null,
    pageRows: 2000,
    flag: true,
    requests: [] as string[],
    answer: null as Response | null,
  };
  const fetch: SourceFetch = async (url) => {
    state.requests.push(url);
    expect(url.startsWith(`${LAYER_URL}/query?`)).toBe(true);
    if (state.answer !== null) return state.answer;
    const params = new URL(url).searchParams;
    expect(params.get('f')).toBe('json');
    if (params.get('returnCountOnly') === 'true') return Response.json({ count: state.count ?? state.features.length });
    const after = Number((/^objectid > (\d+)$/.exec(params.get('where') as string) as RegExpExecArray)[1]);
    const rest = state.features.filter((row) => (row.objectid as number) > after);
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

async function addParcel(db: D1Database, statePin: string, addressNorm: string) {
  await db
    .prepare(`INSERT INTO parcels (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at, state_pin,
      county_pin, county_fips, address_norm) VALUES ('metrogis-parcels', ?1, ?2, 'h', ?2, ?2, ?1, ?1, '27053', ?3)`)
    .bind(statePin, NOW, addressNorm)
    .run();
}

describe('mpca-wimn', () => {
  it('refreshes weekly', () => {
    expect(mpcaWimn).toMatchObject({ id: 'mpca-wimn', intervalHours: 168 });
  });

  it('maps a site, splitting the lists at semicolons', () => {
    expect(toSite(site(0))).toEqual({
      site_id: '900001',
      name: 'EXAMPLE AGGREGATE LLC',
      name_norm: 'EXAMPLE AGGREGATE',
      active: 1,
      address: '100 Example Road',
      address_norm: '100 EXAMPLE RD|SAMPLETON',
      city_name: 'Sampleton',
      county_name: 'Hennepin',
      zip: '55100',
      activity: 'Multiple Activities',
      activities: JSON.stringify(['Air Quality', 'Industrial Stormwater']),
      mpca_ids: JSON.stringify(['05399999', 'MNR059999']),
      program_codes: JSON.stringify(['AQ', 'ST']),
      programs: JSON.stringify(['Air Quality', 'Stormwater']),
      industry: 'Construction Sand and Gravel Mining',
      institutional_control: 0,
      lat: 45.0001,
      lon: -93.3001,
      detail_url: 'https://webapp.pca.state.mn.us/wimn/site/900001',
    });
    expect(toSite(site(1))).toMatchObject({ active: 0, address: 'See location description', address_norm: null, industry: null });
    expect(toSite(site(2))).toMatchObject({
      activities: JSON.stringify(['Petroleum Remediation, Leak Site']),
      institutional_control: 1,
      address_norm: '300 SAMPLE AVE|SAMPLETON',
    });
  });

  it('maps blank and odd values and refuses unreadable ones', () => {
    expect(
      toSite(
        site(0, {
          name: ' ',
          address_street: 'PO Box 46 ',
          address_city: null,
          activity_list: ' ; ',
          mpca_id_list: null,
          latitude: null,
          longitude: Number.NaN,
        }),
      ),
    ).toMatchObject({
      name: null,
      name_norm: null,
      address: 'PO Box 46',
      address_norm: null,
      activities: null,
      mpca_ids: null,
      lat: null,
      lon: null,
    });
    expect(toSite(site(0, { address_city: null, address_street: '5 Main St' })).address_norm).toBeNull();
    expect(() => toSite(site(0, { site_id: 1.5 }))).toThrow('objectid 1 has no whole-number site_id ("1.5")');
    expect(() => toSite(site(0, { site_id: null }))).toThrow('has no whole-number site_id');
    expect(() => toSite(site(0, { active_flag: 'X' }))).toThrow('site 900001 has an unknown active_flag "X"');
    expect(() => toSite(site(0, { ic_flag: null }))).toThrow('site 900001 has an unknown ic_flag "null"');
  });

  it('stores sites with people_index rows and a parcel matched by one address, and a rerun changes nothing', async () => {
    const db = createTestDb();
    await addParcel(db, '27053-0000000000001', '100 EXAMPLE RD|SAMPLETON');
    await addParcel(db, '27123-0000000000003', '300 SAMPLE AVE|SAMPLETON');
    await addParcel(db, '27123-0000000000004', '300 SAMPLE AVE|SAMPLETON');
    const layer = fakeLayer();
    expect(await ingestMpcaWimn(context(db, layer.fetch, NOW, null))).toEqual({ done: true, cursor: null, rowsChanged: 3 });
    expect(
      await rows(db, 'SELECT source_record_id, source_as_of, state_pin, first_seen_at, changed_at FROM environmental_sites ORDER BY id'),
    ).toEqual([
      { source_record_id: '900001', source_as_of: NOW, state_pin: '27053-0000000000001', first_seen_at: NOW, changed_at: NOW },
      { source_record_id: '900002', source_as_of: NOW, state_pin: null, first_seen_at: NOW, changed_at: NOW },
      { source_record_id: '900003', source_as_of: NOW, state_pin: null, first_seen_at: NOW, changed_at: NOW },
    ]);
    expect(
      await rows(db, `SELECT name, name_norm, entity_kind, role, record_table, source_id, removed_at FROM people_index ORDER BY id`),
    ).toEqual(
      [
        ['EXAMPLE AGGREGATE LLC', 'EXAMPLE AGGREGATE', 'business'],
        ['Sample Street Reconstruction - Testville', 'SAMPLE STREET RECONSTRUCTION TESTVILLE', 'unknown'],
        ['Former Example Dry Cleaners', 'FORMER EXAMPLE DRY CLEANERS', 'unknown'],
      ].map(([name, name_norm, entity_kind]) => ({
        name,
        name_norm,
        entity_kind,
        role: 'environmental_site',
        record_table: 'environmental_sites',
        source_id: 'mpca-wimn',
        removed_at: null,
      })),
    );

    expect(await ingestMpcaWimn(context(db, layer.fetch, LATER, null))).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(await rows(db, 'SELECT fetched_at, changed_at FROM environmental_sites WHERE id = 1')).toEqual([
      { fetched_at: LATER, changed_at: NOW },
    ]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM people_index')).toEqual([{ n: 3 }]);
  });

  it('replaces the people_index row when a site changes', async () => {
    const db = createTestDb();
    const layer = fakeLayer();
    await ingestMpcaWimn(context(db, layer.fetch, NOW, null));
    layer.features = [site(0, { name: 'Renamed Gravel Inc' }), site(1), site(2)];
    expect(await ingestMpcaWimn(context(db, layer.fetch, LATER, null))).toMatchObject({ done: true, rowsChanged: 1 });
    expect(await rows(db, 'SELECT name, changed_at FROM environmental_sites WHERE id = 1')).toEqual([
      { name: 'Renamed Gravel Inc', changed_at: LATER },
    ]);
    expect(await rows(db, 'SELECT name, entity_kind, first_seen_at FROM people_index WHERE record_id = 1')).toEqual([
      { name: 'Renamed Gravel Inc', entity_kind: 'business', first_seen_at: LATER },
    ]);
  });

  it('pages by objectid, pauses when the budget runs out and resumes from its cursor', async () => {
    const db = createTestDb();
    const many = Array.from({ length: 5 }, (_, index) => site(index % 3, { objectid: index + 1, site_id: 800000 + index }));
    const layer = fakeLayer(many);
    layer.pageRows = 2;
    const first = await ingestMpcaWimn(context(db, layer.fetch, NOW, null, 2));
    expect(first).toEqual({ done: false, cursor: JSON.stringify({ startedAt: NOW, afterId: 4 }), rowsChanged: 4 });
    const second = await ingestMpcaWimn(context(db, layer.fetch, NEXT, first.cursor));
    expect(second).toEqual({ done: true, cursor: null, rowsChanged: 1 });
    expect(layer.requests.map((url) => new URL(url).searchParams.get('where'))).toEqual([
      'objectid > 0',
      'objectid > 2',
      'objectid > 4',
      '1=1',
    ]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM environmental_sites WHERE removed_at IS NULL')).toEqual([{ n: 5 }]);
  });

  it('pauses between chunks of one page and resumes after the last site written', async () => {
    const db = createTestDb();
    const layer = fakeLayer(Array.from({ length: 300 }, (_, index) => site(0, { objectid: index + 1, site_id: index + 1 })));
    const first = await ingestMpcaWimn(context(db, layer.fetch, NOW, null, 1));
    expect(first).toEqual({ done: false, cursor: JSON.stringify({ startedAt: NOW, afterId: 150 }), rowsChanged: 150 });
    expect(await ingestMpcaWimn(context(db, layer.fetch, NEXT, first.cursor))).toEqual({ done: true, cursor: null, rowsChanged: 150 });
    expect(layer.requests.map((url) => new URL(url).searchParams.get('where'))).toEqual(['objectid > 0', 'objectid > 150', '1=1']);
  });

  it('stores a site with no name without a people_index row', async () => {
    const db = createTestDb();
    await ingestMpcaWimn(context(db, fakeLayer([site(0, { name: ' ' })]).fetch, NOW, null));
    expect(await rows(db, 'SELECT name FROM environmental_sites')).toEqual([{ name: null }]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM people_index')).toEqual([{ n: 0 }]);
  });

  it('pauses before the count and before marking removals when the budget is spent', async () => {
    const db = createTestDb();
    const layer = fakeLayer();
    expect(await ingestMpcaWimn(context(db, layer.fetch, NOW, null, 1))).toMatchObject({ done: false, rowsChanged: 3 });
    expect(layer.requests).toHaveLength(1);
    expect(await ingestMpcaWimn(context(db, layer.fetch, NOW, null, 2))).toMatchObject({ done: false });
    expect(layer.requests.at(-1)).toContain('returnCountOnly=true');
  });

  it('reads one more page when a full page has no transfer flag', async () => {
    const db = createTestDb();
    const layer = fakeLayer(Array.from({ length: 2001 }, (_, index) => site(0, { objectid: index + 1, site_id: index + 1 })));
    layer.flag = false;
    expect(await ingestMpcaWimn(context(db, layer.fetch, NOW, null))).toMatchObject({ done: true, rowsChanged: 2001 });
    expect(layer.requests.map((url) => new URL(url).searchParams.get('where'))).toEqual(['objectid > 0', 'objectid > 2000', '1=1']);
  });

  it('marks sites a full pass did not see as removed, and restores them when they return', async () => {
    const db = createTestDb();
    const layer = fakeLayer();
    await ingestMpcaWimn(context(db, layer.fetch, NOW, null));
    layer.features = [site(0), site(2)];
    expect(await ingestMpcaWimn(context(db, layer.fetch, LATER, null))).toEqual({ done: true, cursor: null, rowsChanged: 1 });
    expect(await rows(db, 'SELECT source_record_id, removed_at FROM environmental_sites WHERE removed_at IS NOT NULL')).toEqual([
      { source_record_id: '900002', removed_at: LATER },
    ]);
    expect(await rows(db, 'SELECT record_id, removed_at FROM people_index WHERE removed_at IS NOT NULL')).toEqual([
      { record_id: 2, removed_at: LATER },
    ]);

    layer.features = sites();
    const back = '2026-12-20T15:00:00Z';
    await ingestMpcaWimn(context(db, layer.fetch, back, null));
    expect(await rows(db, 'SELECT removed_at FROM environmental_sites WHERE id = 2')).toEqual([{ removed_at: null }]);
    expect(await rows(db, 'SELECT removed_at, first_seen_at FROM people_index WHERE record_id = 2')).toEqual([
      { removed_at: null, first_seen_at: back },
    ]);
  });

  it('links an unchanged site to a parcel that loads later, and unlinks it when the parcel goes, without moving changed_at', async () => {
    const db = createTestDb();
    const layer = fakeLayer();
    await ingestMpcaWimn(context(db, layer.fetch, NOW, null));
    const first = 'SELECT state_pin, fetched_at, changed_at FROM environmental_sites WHERE id = 1';
    expect(await rows(db, first)).toEqual([{ state_pin: null, fetched_at: NOW, changed_at: NOW }]);

    await addParcel(db, '27053-0000000000001', '100 EXAMPLE RD|SAMPLETON');
    expect(await ingestMpcaWimn(context(db, layer.fetch, LATER, null))).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(await rows(db, first)).toEqual([{ state_pin: '27053-0000000000001', fetched_at: LATER, changed_at: NOW }]);

    await db.prepare('DELETE FROM parcels').run();
    const after = '2026-12-20T15:00:00Z';
    await ingestMpcaWimn(context(db, layer.fetch, after, null));
    expect(await rows(db, first)).toEqual([{ state_pin: null, fetched_at: after, changed_at: NOW }]);
  });

  it('starts over instead of removing sites when the pass saw fewer sites than the layer holds', async () => {
    const db = createTestDb();
    const layer = fakeLayer();
    await ingestMpcaWimn(context(db, layer.fetch, NOW, null));
    layer.features = [site(0)];
    layer.count = 3;
    expect(await ingestMpcaWimn(context(db, layer.fetch, LATER, null))).toEqual({ done: false, cursor: null, rowsChanged: 0 });
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM environmental_sites WHERE removed_at IS NOT NULL')).toEqual([{ n: 0 }]);
  });

  it('fails loudly on an empty layer and on bad answers', async () => {
    const empty = fakeLayer([]);
    await expect(ingestMpcaWimn(context(createTestDb(), empty.fetch, NOW, null))).rejects.toThrow(
      'mpca-wimn: the layer holds no sites; refusing to treat them as removed',
    );
    const cases: [Response, string][] = [
      [new Response('down', { status: 503 }), 'mpca-wimn: layer query answered HTTP 503'],
      [Response.json({ error: { message: 'Invalid query' } }), 'mpca-wimn: layer query failed: Invalid query'],
      [Response.json({ error: { code: 400 } }), 'mpca-wimn: layer query failed: {"code":400}'],
      [Response.json({}), 'mpca-wimn: layer query answer has no features'],
    ];
    for (const [answer, message] of cases) {
      const layer = fakeLayer();
      layer.answer = answer;
      await expect(ingestMpcaWimn(context(createTestDb(), layer.fetch, NOW, null))).rejects.toThrow(message);
    }
    const noCount = fakeLayer();
    const fetch: SourceFetch = async (url) => (url.includes('returnCountOnly') ? Response.json({ features: [] }) : noCount.fetch(url));
    await expect(ingestMpcaWimn(context(createTestDb(), fetch, NOW, null))).rejects.toThrow('mpca-wimn: count answer has no count');
  });
});
