import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { hennepinSeptic, ingestHennepinSeptic, PERMITS_URL, SITES_URL, toPermit, toSite } from '../src/ingest/hennepin-septic.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

type Attributes = Record<string, string | number | null>;
interface Layer {
  features: { attributes: Attributes }[];
}

const FIXTURE: { permits: Layer; sites: Layer } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'hennepin-septic.json'), 'utf8'),
);
const PERMITS = FIXTURE.permits.features.map((feature) => feature.attributes);
const SITES = FIXTURE.sites.features.map((feature) => feature.attributes);
const NOW = '2026-12-07T15:00:00Z';
const NEXT_WEEK = '2026-12-14T15:00:00Z';

type PermitInput = Parameters<typeof toPermit>[0];
type SiteInput = Parameters<typeof toSite>[0];

function fakeService(permits: Attributes[], sites: Attributes[] = SITES) {
  const service = { permits, sites, requests: [] as string[], pageRows: 2, answer: null as Response | null };
  const page = (rows: Attributes[], idField: string, url: string) => {
    const where = new URL(url).searchParams.get('where') as string;
    const after = Number((new RegExp(`^${idField} > (\\d+)$`).exec(where) as RegExpExecArray)[1]);
    const rest = rows.filter((row) => (row[idField] as number) > after).sort((a, b) => (a[idField] as number) - (b[idField] as number));
    return Response.json({
      features: rest.slice(0, service.pageRows).map((attributes) => ({ attributes })),
      exceededTransferLimit: rest.length > service.pageRows,
    });
  };
  const fetch: SourceFetch = async (url) => {
    service.requests.push(url);
    if (service.answer !== null) return service.answer.clone();
    if (url.startsWith(`${SITES_URL}/query?`)) return page(service.sites, 'SITE_ID', url);
    expect(url.startsWith(`${PERMITS_URL}/query?`)).toBe(true);
    return page(service.permits, 'PERMIT_ID', url);
  };
  return Object.assign(service, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, now: string, cursor: string | null, queriesLeft = 900): IngestContext {
  return { db, fetch, now, cursor, firstLoad: cursor === null, budget: { deadline: Date.now() + 60_000, queriesLeft } };
}

async function rows<T = Record<string, unknown>>(db: D1Database, sql: string): Promise<T[]> {
  return (await db.prepare(sql).all<T>()).results;
}

const wheres = (requests: string[]) => requests.map((url) => new URL(url).searchParams.get('where'));

describe('hennepin-septic', () => {
  it('runs weekly', () => {
    expect(hennepinSeptic).toMatchObject({ id: 'hennepin-septic', intervalHours: 168 });
  });

  it('maps a permit and its site to the permits columns', () => {
    const site = toSite(SITES[0] as SiteInput);
    expect(site).toEqual({ pid: '0000000000001', address: '100 EXAMPLE RD', city: 'EXAMPLEVILLE' });
    expect(toPermit(PERMITS[0] as PermitInput, site)).toEqual({
      permit_number: '26EXA001',
      agency_id: 'county-hennepin',
      city_name: 'EXAMPLEVILLE',
      county_fips: '27053',
      permit_type: 'Septic (SSTS)',
      sub_type: '667',
      status: 'other',
      address: '100 EXAMPLE RD',
      address_norm: '100 EXAMPLE RD|EXAMPLEVILLE',
      county_pin: '0000000000001',
      state_pin: '27053-0000000000001',
    });
  });

  it('reads missing sites, odd parcels and addresses, and a missing permit number', () => {
    expect(toPermit(PERMITS[2] as PermitInput, undefined)).toMatchObject({
      sub_type: null,
      city_name: null,
      address: null,
      address_norm: null,
      county_pin: null,
      state_pin: null,
    });
    const site = toSite({ SITE_ID: 1, PID: ' 12345 ', ADDRESS: 'EXAMPLE RD', CITY: ' ' });
    expect(toPermit(PERMITS[0] as PermitInput, site)).toMatchObject({
      city_name: null,
      address: 'EXAMPLE RD',
      address_norm: null,
      county_pin: '12345',
      state_pin: null,
    });
    expect(() => toPermit({ ...PERMITS[0], PERMIT_NO: ' ' } as PermitInput, site)).toThrow(
      'hennepin-septic: permit 900001 has no PERMIT_NO',
    );
  });

  it('loads every permit with its site, paging both layers', async () => {
    const db = createTestDb();
    const service = fakeService(PERMITS);
    const result = await ingestHennepinSeptic(context(db, service.fetch, NOW, null));
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 3 });
    expect(wheres(service.requests)).toEqual(['SITE_ID > 0', 'PERMIT_ID > 0', 'PERMIT_ID > 900002']);
    expect(Object.fromEntries(new URL(service.requests[1]).searchParams)).toMatchObject({
      outFields: 'PERMIT_ID,PERMIT_NO,SITE_ID,PERMIT_TYPE',
      orderByFields: 'PERMIT_ID',
      resultRecordCount: '2000',
      returnGeometry: 'false',
    });
    expect(
      await rows(
        db,
        'SELECT source_id, source_record_id, source_as_of, first_seen_at, permit_number, state_pin, city_name FROM permits ORDER BY id',
      ),
    ).toEqual([
      {
        source_id: 'hennepin-septic',
        source_record_id: '900001',
        source_as_of: NOW,
        first_seen_at: NOW,
        permit_number: '26EXA001',
        state_pin: '27053-0000000000001',
        city_name: 'EXAMPLEVILLE',
      },
      {
        source_id: 'hennepin-septic',
        source_record_id: '900002',
        source_as_of: NOW,
        first_seen_at: NOW,
        permit_number: '26EXA002',
        state_pin: '27053-0000000000002',
        city_name: 'SAMPLETON',
      },
      {
        source_id: 'hennepin-septic',
        source_record_id: '900003',
        source_as_of: NOW,
        first_seen_at: NOW,
        permit_number: '25SMP014',
        state_pin: '27053-0000000000001',
        city_name: 'EXAMPLEVILLE',
      },
    ]);
  });

  it('changes nothing on a rerun, updates a moved site and marks dropped permits removed, then brings them back', async () => {
    const db = createTestDb();
    await ingestHennepinSeptic(context(db, fakeService(PERMITS).fetch, NOW, null));
    expect(await ingestHennepinSeptic(context(db, fakeService(PERMITS).fetch, NEXT_WEEK, null))).toMatchObject({ rowsChanged: 0 });

    const moved = SITES.map((site) => (site.SITE_ID === 500002 ? { ...site, ADDRESS: '201 SAMPLE LN' } : site));
    const later = '2026-12-21T15:00:00Z';
    expect(await ingestHennepinSeptic(context(db, fakeService(PERMITS.slice(1), moved).fetch, later, null))).toMatchObject({
      rowsChanged: 2,
    });
    expect(await rows(db, 'SELECT source_record_id, address, changed_at, removed_at FROM permits ORDER BY id')).toEqual([
      { source_record_id: '900001', address: '100 EXAMPLE RD', changed_at: NOW, removed_at: later },
      { source_record_id: '900002', address: '201 SAMPLE LN', changed_at: later, removed_at: null },
      { source_record_id: '900003', address: '100 EXAMPLE RD', changed_at: NOW, removed_at: null },
    ]);

    await ingestHennepinSeptic(context(db, fakeService(PERMITS).fetch, '2026-12-28T15:00:00Z', null));
    expect(await rows(db, "SELECT removed_at FROM permits WHERE source_record_id = '900001'")).toEqual([{ removed_at: null }]);
  });

  it('pauses when the budget runs out and resumes the pass from its cursor', async () => {
    const db = createTestDb();
    const service = fakeService(PERMITS);
    const first = await ingestHennepinSeptic(context(db, service.fetch, NOW, null, 1));
    expect(first).toEqual({ done: false, cursor: JSON.stringify({ startedAt: NOW, afterId: 900002, seen: 2 }), rowsChanged: 2 });

    const second = await ingestHennepinSeptic(context(db, service.fetch, '2026-12-07T16:00:00Z', first.cursor, 1));
    expect(second).toEqual({ done: false, cursor: JSON.stringify({ startedAt: NOW, afterId: 900003, seen: 3 }), rowsChanged: 1 });

    const none = await ingestHennepinSeptic(context(db, service.fetch, '2026-12-07T17:00:00Z', second.cursor, 0));
    expect(none).toEqual({ done: false, cursor: second.cursor, rowsChanged: 0 });

    const last = await ingestHennepinSeptic(context(db, service.fetch, '2026-12-07T18:00:00Z', second.cursor));
    expect(last).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(await rows(db, 'SELECT source_as_of, removed_at FROM permits')).toEqual(Array(3).fill({ source_as_of: NOW, removed_at: null }));
  });

  it('pauses before marking removals when the budget is spent', async () => {
    const db = createTestDb();
    const service = fakeService(PERMITS);
    service.pageRows = 3;
    const result = await ingestHennepinSeptic(context(db, service.fetch, NOW, null, 1));
    expect(result).toEqual({ done: false, cursor: JSON.stringify({ startedAt: NOW, afterId: 900003, seen: 3 }), rowsChanged: 3 });
  });

  it('pauses between the 500-permit chunks of one page', async () => {
    const db = createTestDb();
    const many = Array.from({ length: 501 }, (_, i) => ({ ...PERMITS[0], PERMIT_ID: 900001 + i, PERMIT_NO: `26EXA${i}` }));
    const service = fakeService(many);
    service.pageRows = 2000;
    const result = await ingestHennepinSeptic(context(db, service.fetch, NOW, null, 1));
    expect(result).toEqual({ done: false, cursor: JSON.stringify({ startedAt: NOW, afterId: 900500, seen: 500 }), rowsChanged: 500 });
  });

  it('reads every page of the sites layer', async () => {
    const db = createTestDb();
    const service = fakeService(PERMITS);
    service.pageRows = 1;
    await ingestHennepinSeptic(context(db, service.fetch, NOW, null));
    expect(wheres(service.requests).slice(0, 3)).toEqual(['SITE_ID > 0', 'SITE_ID > 500001', 'PERMIT_ID > 0']);
    expect(await rows(db, 'SELECT count(*) AS n FROM permits WHERE state_pin IS NOT NULL')).toEqual([{ n: 3 }]);
  });

  it('refuses an empty layer and reports source errors', async () => {
    const db = createTestDb();
    await expect(ingestHennepinSeptic(context(db, fakeService([]).fetch, NOW, null))).rejects.toThrow(
      'hennepin-septic: the layer returned no permits; refusing to treat every permit as removed',
    );
    const service = fakeService(PERMITS);
    const run = () => ingestHennepinSeptic(context(db, service.fetch, NOW, null));
    service.answer = new Response('down', { status: 503 });
    await expect(run()).rejects.toThrow('hennepin-septic: sites query answered HTTP 503');
    service.answer = Response.json({ error: { message: 'Invalid query' } });
    await expect(run()).rejects.toThrow('hennepin-septic: sites query failed: Invalid query');
    service.answer = Response.json({ error: { code: 500 } });
    await expect(run()).rejects.toThrow('hennepin-septic: sites query failed: {"code":500}');
    service.answer = Response.json({});
    await expect(run()).rejects.toThrow('hennepin-septic: sites query answer has no features');
    service.answer = Response.json({ features: [{ attributes: { SITE_ID: 'x' } }] });
    await expect(run()).rejects.toThrow('hennepin-septic: a row has no integer SITE_ID');
    const badPermit: SourceFetch = async (url) =>
      url.startsWith(`${PERMITS_URL}/query?`)
        ? Response.json({ features: [{ attributes: { ...PERMITS[0], PERMIT_ID: null } }] })
        : fakeService(PERMITS).fetch(url);
    await expect(ingestHennepinSeptic(context(db, badPermit, NOW, null))).rejects.toThrow(
      'hennepin-septic: a row has no integer PERMIT_ID',
    );
  });

  it('leaves a permit without a numeric site id unplaced', async () => {
    const db = createTestDb();
    await ingestHennepinSeptic(context(db, fakeService([{ ...PERMITS[0], SITE_ID: null }]).fetch, NOW, null));
    expect(await rows(db, 'SELECT address, state_pin FROM permits')).toEqual([{ address: null, state_pin: null }]);
  });
});
