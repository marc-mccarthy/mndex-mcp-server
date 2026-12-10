import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  API_URL,
  CONTRACTS_PER_RUN,
  connex,
  type Detail,
  ingestConnex,
  type List,
  type ListRow,
  needsDetail,
  stateProjectNumber,
} from '../src/ingest/connex.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { type Skips, tooManySkipped } from '../src/ingest/skips.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

const FIXTURE = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'connex.json'), 'utf8'));
const NOW = '2026-12-06T15:00:00Z';
const NEXT_DAY = '2026-12-07T15:00:00Z';
const ONEOFFICE = 'https://mn-ci-example.app.rtvision.com/api/table/';
const ONEOFFICE_CONTRACT = `${ONEOFFICE}construction/public:contract/502`;
const ONEOFFICE_ORGANIZATION = `${ONEOFFICE}core/formSelect:organization/9001`;

const clone = <T>(value: T): T => structuredClone(value);

function fakeConnex() {
  const state = {
    lists: {
      'out-for-bid': clone(FIXTURE.listOutForBid.data),
      upcoming: clone(FIXTURE.listUpcoming.data),
      awarded: clone(FIXTURE.listAwarded.data),
    } as Record<List, ListRow[]>,
    contracts: clone(FIXTURE.contracts) as Record<string, { data: Detail } | undefined>,
    organization: clone(FIXTURE.oneOfficeOrganization) as unknown,
    statuses: new Map<string, number>(),
    totalRows: undefined as number | undefined,
    requests: [] as string[],
  };
  const fetch: SourceFetch = async (url) => {
    state.requests.push(url);
    const status = state.statuses.get(url);
    if (status !== undefined) return new Response('error', { status });
    const list = /^https:\/\/connex\.rtvision\.com\/api\/contract\/list-([a-z-]+)\?limit=20000&offset=0$/.exec(url);
    if (list !== null) {
      const data = state.lists[list[1] as List];
      return Response.json({ data, meta: { messages: [], totalRows: state.totalRows ?? data.length } });
    }
    if (url.startsWith(API_URL)) {
      const body = state.contracts[url.slice(API_URL.length)];
      return body === undefined ? Response.json({ data: null, meta: { messages: [] } }, { status: 404 }) : Response.json(body);
    }
    if (url === ONEOFFICE_CONTRACT) return Response.json(FIXTURE.oneOfficeContract);
    if (url === ONEOFFICE_ORGANIZATION) {
      return state.organization === null ? Response.json(FIXTURE.oneOfficeNotFound, { status: 404 }) : Response.json(state.organization);
    }
    throw new Error(`unexpected request ${url}`);
  };
  return Object.assign(state, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, now: string, cursor: string | null, queries = 900): IngestContext {
  return { db, fetch, now, cursor, firstLoad: cursor === null, budget: { deadline: Date.now() + 60_000, queriesLeft: queries } };
}

async function rows<T = Record<string, unknown>>(db: D1Database, sql: string): Promise<T[]> {
  return (await db.prepare(sql).all<T>()).results;
}

async function opportunity(db: D1Database, id: string) {
  return (await rows(db, `SELECT * FROM opportunities WHERE source_record_id = '${id}'`))[0];
}

async function award(db: D1Database, id: string) {
  return (await rows(db, `SELECT * FROM contract_awards WHERE source_record_id = '${id}'`))[0];
}

async function firstLoad() {
  const db = createTestDb();
  const site = fakeConnex();
  const result = await ingestConnex(context(db, site.fetch, NOW, null));
  return { db, site, result };
}

describe('connex', () => {
  it('runs daily', () => {
    expect(connex).toMatchObject({ id: 'connex', intervalHours: 24 });
  });

  it('loads every Minnesota contract with its awardee', async () => {
    const { db, site, result } = await firstLoad();
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 6 });
    expect(site.requests).toEqual([
      `${API_URL}list-upcoming?limit=20000&offset=0`,
      `${API_URL}list-out-for-bid?limit=20000&offset=0`,
      `${API_URL}list-awarded?limit=20000&offset=0`,
      `${API_URL}90001`,
      `${API_URL}90003`,
      `${API_URL}90004`,
      `${API_URL}90002`,
      ONEOFFICE_CONTRACT,
      ONEOFFICE_ORGANIZATION,
    ]);
    expect(await rows(db, 'SELECT source_record_id FROM opportunities ORDER BY source_record_id')).toEqual(
      ['90001', '90002', '90003', '90004'].map((id) => ({ source_record_id: id })),
    );

    expect(await opportunity(db, '90001')).toMatchObject({
      source_id: 'connex',
      fetched_at: NOW,
      source_as_of: null,
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
      agency_id: 'county-example',
      title: 'CP 099-001-001 Example Road Resurfacing',
      description:
        'Example Road Resurfacing\n\nCounty Highway Project\nExample, Minnesota\nSealed bids will be received until 2:00 PM on Tuesday, January 12, 2027.',
      solicitation_type: 'bid',
      category: 'Surfacing',
      agency_number: '20271',
      state_project_number: '099-601-011',
      status: 'open',
      status_raw: 'out-for-bid',
      posted_at: '2026-12-15',
      due_at: '2027-01-12T20:00:00Z',
      city_name: 'Example Township',
      contact: 'Engineer, Example',
      detail_url: 'https://connex.rtvision.com/contract/out-for-bid/90001',
      documents: JSON.stringify([
        { title: 'Advertisement for bids', url: 'https://mn-co-example.app.rtvision.com/construction/bidding/contract?contract=501' },
      ]),
    });
    expect(await opportunity(db, '90003')).toMatchObject({
      status: 'unknown',
      status_raw: 'upcoming',
      category: 'Bridge',
      state_project_number: '099-599-001',
      description: null,
      contact: null,
      documents: null,
      due_at: '2027-03-02T16:00:00Z',
    });
    expect(await opportunity(db, '90002')).toMatchObject({
      agency_id: 'city-example',
      status: 'awarded',
      category: null,
      due_at: '2026-04-14T19:00:00Z',
      detail_url: 'https://connex.rtvision.com/contract/awarded/90002',
    });

    expect(await award(db, '90002')).toMatchObject({
      source_id: 'connex',
      first_seen_at: NOW,
      changed_at: NOW,
      agency_id: 'city-example',
      title: 'Example Street Reconstruction',
      contract_number: '2026-101',
      state_project_number: null,
      opportunity_source_record_id: '90002',
      awardee_name: 'Example Paving, Inc.',
      awardee_name_norm: 'EXAMPLE PAVING',
      awardee_ref: '7001',
      award_cents: null,
      awarded_on: '2026-05-04',
      bid_opened_on: '2026-04-14',
    });
    expect(await award(db, '90004')).toMatchObject({
      agency_id: 'county-sample',
      state_project_number: '099-699-001',
      awardee_name: null,
      awardee_ref: null,
      awarded_on: null,
      bid_opened_on: '2026-03-02',
    });
    expect(
      await rows(db, 'SELECT name, name_norm, entity_kind, role, record_table, shared_key, source_id, removed_at FROM people_index'),
    ).toEqual([
      {
        name: 'Example Paving, Inc.',
        name_norm: 'EXAMPLE PAVING',
        entity_kind: 'business',
        role: 'awardee',
        record_table: 'contract_awards',
        shared_key: 'connex:7001',
        source_id: 'connex',
        removed_at: null,
      },
    ]);
  });

  it('refetches only open bids on an unchanged day and writes nothing', async () => {
    const { db, site } = await firstLoad();
    site.requests.length = 0;
    const result = await ingestConnex(context(db, site.fetch, NEXT_DAY, null));
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(site.requests.slice(3)).toEqual([`${API_URL}90001`]);
    expect(await opportunity(db, '90001')).toMatchObject({ fetched_at: NEXT_DAY, changed_at: NOW });
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM people_index')).toEqual([{ n: 1 }]);
  });

  it('marks contracts and awards that leave the lists removed, and restores them when they return', async () => {
    const { db, site } = await firstLoad();
    site.lists.awarded = site.lists.awarded.filter((row) => row.id !== 90002);
    site.lists.upcoming = [];
    const result = await ingestConnex(context(db, site.fetch, NEXT_DAY, null));
    expect(result.rowsChanged).toBe(3);
    expect(await opportunity(db, '90002')).toMatchObject({ removed_at: NEXT_DAY });
    expect(await opportunity(db, '90003')).toMatchObject({ removed_at: NEXT_DAY });
    expect(await award(db, '90002')).toMatchObject({ removed_at: NEXT_DAY });
    expect(await rows(db, 'SELECT removed_at FROM people_index')).toEqual([{ removed_at: NEXT_DAY }]);

    const back = fakeConnex();
    await ingestConnex(context(db, back.fetch, '2026-12-08T15:00:00Z', null));
    expect(back.requests.slice(3)).toEqual([
      `${API_URL}90001`,
      `${API_URL}90003`,
      `${API_URL}90002`,
      ONEOFFICE_CONTRACT,
      ONEOFFICE_ORGANIZATION,
    ]);
    expect(await opportunity(db, '90002')).toMatchObject({ removed_at: null, changed_at: NOW });
    expect(await award(db, '90002')).toMatchObject({ removed_at: null });
    expect(await rows(db, 'SELECT removed_at FROM people_index')).toEqual([{ removed_at: null }]);
  });

  it('records a new awardee and a moved bid date', async () => {
    const { db, site } = await firstLoad();
    site.lists.upcoming[0].bidOpening = '2027-03-09T16:00:00.000Z';
    site.organization = { data: { id: 9001, name: 'Sample Builders LLC', connex_id: null } };
    (site.contracts['90002'] as { data: Detail }).data.contractorId = null;
    site.lists.awarded[0].award = '2026-05-05';
    const result = await ingestConnex(context(db, site.fetch, NEXT_DAY, null));
    expect(result.rowsChanged).toBe(2);
    expect(await opportunity(db, '90003')).toMatchObject({ due_at: '2027-03-09T16:00:00Z', changed_at: NEXT_DAY });
    expect(await award(db, '90002')).toMatchObject({
      awardee_name: 'Sample Builders LLC',
      awardee_ref: null,
      awarded_on: '2026-05-05',
      changed_at: NEXT_DAY,
    });
    expect(await rows(db, 'SELECT name, shared_key, first_seen_at FROM people_index')).toEqual([
      { name: 'Sample Builders LLC', shared_key: null, first_seen_at: NEXT_DAY },
    ]);
  });

  it('stores a contract the detail call no longer finds from its list row', async () => {
    const db = createTestDb();
    const site = fakeConnex();
    site.contracts['90002'] = undefined;
    await ingestConnex(context(db, site.fetch, NOW, null));
    expect(site.requests).not.toContain(ONEOFFICE_CONTRACT);
    expect(await opportunity(db, '90002')).toMatchObject({
      agency_id: 'city-example',
      title: 'Example Street Reconstruction',
      description: null,
      due_at: null,
      posted_at: null,
    });
    expect(await award(db, '90002')).toMatchObject({ awardee_name: null, awarded_on: '2026-05-04', bid_opened_on: null });
  });

  it("stores the county of a county agency, and a city agency's city and its county when known", async () => {
    const db = createTestDb();
    const site = fakeConnex();
    const agency = (id: string, name: string) => {
      (site.contracts[id] as { data: Detail }).data.agency = { name };
    };
    agency('90001', 'St. Louis County');
    agency('90003', 'Wsb-consultant');
    agency('90002', 'City of Bloomington');
    agency('90004', 'City of Example');
    await ingestConnex(context(db, site.fetch, NOW, null));
    const location = 'SELECT source_record_id, agency_id, city_name, county_fips FROM opportunities ORDER BY source_record_id';
    expect(await rows(db, location)).toEqual([
      { source_record_id: '90001', agency_id: 'county-st-louis', city_name: 'Example Township', county_fips: '27137' },
      { source_record_id: '90002', agency_id: 'city-bloomington', city_name: 'Bloomington', county_fips: '27053' },
      { source_record_id: '90003', agency_id: 'wsb-consultant', city_name: null, county_fips: null },
      { source_record_id: '90004', agency_id: 'city-example', city_name: 'Example', county_fips: null },
    ]);
  });

  // Connex 71612 (2026-12-10): the contract's own city field reads "City of St. Louis Park".
  it('drops "City of" from a contract city and knows St. Louis Park is in Hennepin County', async () => {
    const db = createTestDb();
    const site = fakeConnex();
    const detail = (site.contracts['90002'] as { data: Detail }).data;
    detail.agency = { name: 'City of St. Louis Park' };
    detail.city = 'City of St. Louis Park';
    await ingestConnex(context(db, site.fetch, NOW, null));
    expect(await opportunity(db, '90002')).toMatchObject({
      agency_id: 'city-st-louis-park',
      city_name: 'St. Louis Park',
      county_fips: '27053',
    });
  });

  // Production, 2026-12-10: 19 awarded bids of these seven cities had no county.
  it('knows the county of each single-county city with Connex awards', async () => {
    const cities: [string, string][] = [
      ['City of New Ulm', '27015'],
      ['City of Maple Grove', '27053'],
      ['City of Robbinsdale', '27053'],
      ['City of Coon Rapids', '27003'],
      ['City of Grand Rapids', '27061'],
      ['City of St. Paul', '27123'],
      ['City of Marshall', '27083'],
    ];
    for (const [name, county] of cities) {
      const db = createTestDb();
      const site = fakeConnex();
      (site.contracts['90002'] as { data: Detail }).data.agency = { name };
      await ingestConnex(context(db, site.fetch, NOW, null));
      expect(await opportunity(db, '90002')).toMatchObject({ county_fips: county });
    }
  });

  it('fills what it can from sparse contracts', async () => {
    const db = createTestDb();
    const site = fakeConnex();
    site.lists.awarded[1].agency = null;
    site.contracts['90004'] = {} as { data: Detail };
    site.lists.upcoming[0].name = null;
    (site.contracts['90003'] as { data: Detail }).data.projects = null;
    site.organization = { data: { id: 9001, name: 'Jane Q Sample', connex_id: 7001 } };
    await ingestConnex(context(db, site.fetch, NOW, null));
    expect(await opportunity(db, '90004')).toMatchObject({ agency_id: null, title: 'CSAH 99 Safety Improvements' });
    expect(await opportunity(db, '90003')).toMatchObject({ title: 'Example Bridge Replacement', state_project_number: null });
    expect(await rows(db, 'SELECT name, entity_kind FROM people_index')).toEqual([{ name: 'Jane Q Sample', entity_kind: 'unknown' }]);
  });

  it('rechecks a recent award with no awardee once a day', async () => {
    const db = createTestDb();
    const site = fakeConnex();
    site.organization = null;
    site.lists.awarded[0].award = '2026-11-20';
    await ingestConnex(context(db, site.fetch, NOW, null));
    expect(await award(db, '90002')).toMatchObject({ awardee_name: null });
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM people_index')).toEqual([{ n: 0 }]);

    site.requests.length = 0;
    await ingestConnex(context(db, site.fetch, NOW, JSON.stringify({ passStartedAt: NOW })));
    expect(site.requests).toHaveLength(3);

    site.organization = clone(FIXTURE.oneOfficeOrganization);
    await ingestConnex(context(db, site.fetch, NEXT_DAY, null));
    expect(await award(db, '90002')).toMatchObject({ awardee_name: 'Example Paving, Inc.' });
  });

  it("stores an award on a consultant's own OneOffice without its awardee, counts it skipped, and never asks that host", async () => {
    const db = createTestDb();
    const site = fakeConnex();
    (site.contracts['90002'] as { data: Detail }).data.appSite = { fqdn: 'oneoffice.wsbeng.com' };
    const ctx = context(db, site.fetch, NOW, null);
    await ingestConnex(ctx);
    expect(await award(db, '90002')).toMatchObject({ awardee_name: null });
    expect(site.requests.filter((url) => !url.startsWith(API_URL))).toEqual([]);
    expect(ctx.skips).toMatchObject({
      skipped: 1,
      first: 'connex: contract 90002 names OneOffice host "oneoffice.wsbeng.com", which MNdex does not ask; its awardee is left out',
    });
  });

  it('counts an unexpected OneOffice host as skipped, not thrown, even when it is the only contract a run reads', async () => {
    const db = createTestDb();
    const site = fakeConnex();
    (site.contracts['90002'] as { data: Detail }).data.appSite = { fqdn: 'evil.example.com' };
    site.lists['out-for-bid'] = [];
    site.lists.upcoming = [];
    site.lists.awarded[0].award = '2026-11-20';
    await ingestConnex(context(db, site.fetch, NOW, null));
    site.requests.length = 0;
    const ctx = context(db, site.fetch, NEXT_DAY, null);
    expect(await ingestConnex(ctx)).toMatchObject({ done: true });
    expect(site.requests.filter((url) => !url.startsWith(API_URL))).toEqual([]);
    expect(ctx.skips).toMatchObject({ skipped: 1, first: expect.stringContaining('"evil.example.com"') });
    expect(tooManySkipped(ctx.skips as Skips)).toBe(false);
    expect(await award(db, '90002')).toMatchObject({ awardee_name: null, removed_at: null });
  });

  it('treats a missing OneOffice contract or contractor as no awardee', async () => {
    const db = createTestDb();
    const site = fakeConnex();
    site.statuses.set(ONEOFFICE_CONTRACT, 404);
    site.lists.awarded[0].award = '2026-11-20';
    await ingestConnex(context(db, site.fetch, NOW, null));
    expect(await award(db, '90002')).toMatchObject({ awardee_name: null });
    expect(site.requests).not.toContain(ONEOFFICE_ORGANIZATION);

    site.statuses.clear();
    site.organization = { data: { id: 9001, name: ' [1 Sample Road, Example MN 55000]', connex_id: 7001 } };
    await ingestConnex(context(db, site.fetch, NEXT_DAY, null));
    expect(await award(db, '90002')).toMatchObject({ awardee_name: null });

    site.organization = { data: { id: 9001, name: 'Example Paving, Inc.', connex_id: null } };
    await ingestConnex(context(db, site.fetch, '2026-12-08T15:00:00Z', null));
    expect(await award(db, '90002')).toMatchObject({ awardee_name: 'Example Paving, Inc.', awardee_ref: '7001' });
  });

  it('treats a Connex id of 0 as no id, so unrelated contractors never share the key connex:0', async () => {
    const db = createTestDb();
    const site = fakeConnex();
    site.organization = { data: { id: 9001, name: 'New Look Contracting', connex_id: 0 } };
    (site.contracts['90002'] as { data: Detail }).data.contractorId = 0;
    await ingestConnex(context(db, site.fetch, NOW, null));
    expect(await award(db, '90002')).toMatchObject({ awardee_name: 'New Look Contracting', awardee_ref: null });
    expect(await rows(db, 'SELECT shared_key FROM people_index')).toEqual([{ shared_key: null }]);

    (site.contracts['90002'] as { data: Detail }).data.contractorId = 7001;
    site.lists.awarded[0].award = '2026-05-05';
    await ingestConnex(context(db, site.fetch, NEXT_DAY, null));
    expect(await award(db, '90002')).toMatchObject({ awardee_ref: '7001' });
    expect(await rows(db, 'SELECT shared_key FROM people_index')).toEqual([{ shared_key: 'connex:7001' }]);
  });

  it('pauses after its per-run contract limit and resumes the same pass', async () => {
    const db = createTestDb();
    const site = fakeConnex();
    const template = site.lists.awarded[1];
    site.lists.awarded = Array.from({ length: CONTRACTS_PER_RUN + 6 }, (_, i) => ({ ...template, id: 100000 + i, number: `N${i}` }));
    const first = await ingestConnex(context(db, site.fetch, NOW, null));
    expect(first.done).toBe(false);
    expect(JSON.parse(first.cursor as string)).toEqual({ passStartedAt: NOW });
    expect(site.requests.filter((url) => /contract\/\d+$/.test(url))).toHaveLength(CONTRACTS_PER_RUN);

    site.requests.length = 0;
    const second = await ingestConnex(context(db, site.fetch, '2026-12-06T16:00:00Z', first.cursor));
    expect(second).toMatchObject({ done: true, cursor: null });
    expect(site.requests.slice(3)).toHaveLength(8);
    expect(await rows(db, "SELECT COUNT(*) AS n FROM contract_awards WHERE source_record_id LIKE '1%'")).toEqual([
      { n: CONTRACTS_PER_RUN + 6 },
    ]);
  });

  it('pauses without fetching when the tick budget is spent', async () => {
    const db = createTestDb();
    const site = fakeConnex();
    const spent = await ingestConnex(context(db, site.fetch, NOW, null, 0));
    expect(spent).toEqual({ done: false, cursor: JSON.stringify({ passStartedAt: NOW }), rowsChanged: 0 });
    expect(site.requests).toEqual([]);

    const fewQueries = await ingestConnex(context(db, site.fetch, NOW, null, 2));
    expect(fewQueries.done).toBe(false);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM opportunities')).toEqual([{ n: 0 }]);
  });

  it('stops with a named error on a bad answer', async () => {
    const failing = async (change: (site: ReturnType<typeof fakeConnex>) => void) => {
      const site = fakeConnex();
      change(site);
      return ingestConnex(context(createTestDb(), site.fetch, NOW, null));
    };
    await expect(failing((site) => site.statuses.set(`${API_URL}list-upcoming?limit=20000&offset=0`, 500))).rejects.toThrow(
      'connex: list-upcoming answered HTTP 500',
    );
    await expect(failing((site) => (site.totalRows = 9999))).rejects.toThrow('connex: list-upcoming returned 1 of 9999 rows');
    await expect(failing((site) => (site.lists.awarded = []))).rejects.toThrow('list-awarded has no Minnesota rows');
    await expect(failing((site) => site.statuses.set(`${API_URL}90001`, 503))).rejects.toThrow('connex: contract 90001 answered HTTP 503');
    await expect(failing((site) => site.statuses.set(ONEOFFICE_ORGANIZATION, 500))).rejects.toThrow(
      'connex: OneOffice organization 9001 on mn-ci-example.app.rtvision.com answered HTTP 500',
    );
    await expect(
      failing((site) => {
        site.lists['out-for-bid'][0].name = ' ';
        (site.contracts['90001'] as { data: Detail }).data.name = null;
      }),
    ).rejects.toThrow('connex: contract 90001 has no name');
  });

  it('reads a list without a data array as an error', async () => {
    const site = fakeConnex();
    const fetch: SourceFetch = async (url) => (url.includes('list-') ? Response.json({ meta: {} }) : site.fetch(url));
    await expect(ingestConnex(context(createTestDb(), fetch, NOW, null))).rejects.toThrow('connex: list-upcoming has no data array');
  });

  it('pulls the state project number from SP and SAP references', () => {
    expect(stateProjectNumber('CP 001-090-050, SAP 010-611-023')).toBe('010-611-023');
    expect(stateProjectNumber('S.P. 8680-172')).toBe('8680-172');
    expect(stateProjectNumber('CSAH 99 CP 001-090-050')).toBeNull();
  });

  it('asks for a contract again only when its list values moved', () => {
    const stored = {
      id: '1',
      fetched_at: NOW,
      title: 'Road',
      agency_number: 'A1',
      status_raw: 'awarded',
      due_at: null,
      removed_at: null,
      awarded_on: '2026-01-05',
      awardee_name: 'Firm',
    };
    const row: ListRow = { id: 1, name: 'Road', agency: 'X County, MN', state: 'Minnesota', number: 'A1', award: '2026-01-05' };
    const pass = NEXT_DAY;
    expect(needsDetail({ row, list: 'awarded' }, stored, pass)).toBe(false);
    expect(needsDetail({ row, list: 'awarded' }, { ...stored, fetched_at: pass }, pass)).toBe(false);
    expect(needsDetail({ row: { ...row, name: 'Road 2' }, list: 'awarded' }, stored, pass)).toBe(true);
    expect(needsDetail({ row: { ...row, number: 'A2' }, list: 'awarded' }, stored, pass)).toBe(true);
    expect(needsDetail({ row: { ...row, award: null }, list: 'awarded' }, stored, pass)).toBe(false);
    expect(needsDetail({ row, list: 'awarded' }, { ...stored, awardee_name: null }, pass)).toBe(false);
    const recent = { ...row, award: '2026-11-01' };
    expect(needsDetail({ row: recent, list: 'awarded' }, { ...stored, awardee_name: null, awarded_on: '2026-11-01' }, pass)).toBe(true);
    const undated = { ...row, award: null };
    expect(needsDetail({ row: undated, list: 'awarded' }, { ...stored, awardee_name: null, awarded_on: null }, pass)).toBe(false);
    expect(needsDetail({ row, list: 'awarded' }, { ...stored, removed_at: NOW }, pass)).toBe(true);
    expect(needsDetail({ row, list: 'out-for-bid' }, stored, pass)).toBe(true);
    expect(needsDetail({ row, list: 'awarded' }, undefined, pass)).toBe(true);
    const upcoming = { ...stored, status_raw: 'upcoming', due_at: '2027-03-02T16:00:00Z' };
    expect(needsDetail({ row: { ...row, bidOpening: '2027-03-02T16:00:00.000Z' }, list: 'upcoming' }, upcoming, pass)).toBe(false);
    expect(needsDetail({ row: { ...row, bidOpening: null }, list: 'upcoming' }, upcoming, pass)).toBe(false);
    expect(needsDetail({ row, list: 'upcoming' }, stored, pass)).toBe(true);
  });
});
