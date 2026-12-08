import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  advance,
  apiUrl,
  type Contact,
  type Detail,
  MAX_DETAILS_PER_RUN,
  type SearchResult,
  searchBody,
  toPermit,
  toSearchRow,
  windowEnd,
} from '../src/ingest/energov-permits.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { SITE, saintPaulPermits } from '../src/ingest/saint-paul-permits.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

const FIXTURE: {
  search: { Result: { EntityResults: SearchResult[] } };
  permitdetail: { Result: Detail };
  contacts: { Result: Contact[] };
} = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'saint-paul-permits.json'), 'utf8'));
const NOW = '2026-12-06T15:00:00Z';
const NEXT_DAY = '2026-12-07T15:00:00Z';
const NEXT_MONTH = '2027-01-06T15:00:00Z';
const SEARCH = FIXTURE.search.Result.EntityResults;
const CASE_1 = '00000000-0000-4000-8000-000000000001';
const API_URL = apiUrl(SITE);

interface FakePermit {
  search: SearchResult;
  detail: Detail;
  contacts: Contact[];
}

function permit(shape: number, overrides: Partial<SearchResult> = {}, detail: Detail = {}): FakePermit {
  return {
    search: { ...SEARCH[shape], ...overrides },
    detail: { ...FIXTURE.permitdetail.Result, ...detail },
    contacts: FIXTURE.contacts.Result,
  };
}

function numbered(count: number, issueDate: string): FakePermit[] {
  return Array.from({ length: count }, (_, index) =>
    permit(0, { CaseId: `case-${index}`, CaseNumber: `P-${String(index).padStart(4, '0')}`, IssueDate: `${issueDate}T00:00:00` }),
  );
}

interface SearchCall {
  field: string;
  from: string;
  to: string;
  page: number;
}

function fakePaulie(permits: FakePermit[]) {
  const server = { permits, searches: [] as SearchCall[], details: [] as string[], contacts: [] as string[] };
  const fetch: SourceFetch = async (url, init = {}) => {
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('tenantname')).toBe('cityofstpaulmnprod');
    const body = JSON.parse(init.body as string);
    if (url === `${API_URL}/search/search`) {
      const criteria = body.PermitCriteria;
      const field = criteria.IssueDateFrom !== undefined ? 'IssueDate' : 'FinalDate';
      const from = criteria[`${field}From`].slice(0, 10);
      const to = criteria[`${field}To`].slice(0, 10);
      server.searches.push({ field, from, to, page: body.PageNumber });
      const matches = server.permits
        .filter((p) => {
          const date = (p.search[field as 'IssueDate' | 'FinalDate'] ?? '').slice(0, 10);
          return date !== '' && date >= from && date <= to;
        })
        .sort((a, b) => String(a.search.CaseNumber).localeCompare(String(b.search.CaseNumber)));
      const start = (body.PageNumber - 1) * body.PageSize;
      return Response.json({ Success: true, Result: { EntityResults: matches.slice(start, start + body.PageSize).map((p) => p.search) } });
    }
    const found = server.permits.find((p) => p.search.CaseId === body.EntityId) as FakePermit;
    if (url === `${API_URL}/permits/permitdetail`) {
      server.details.push(body.EntityId);
      return Response.json({ Success: true, Result: found.detail });
    }
    expect(url).toBe(`${API_URL}/entity/contacts/search/search`);
    server.contacts.push(body.EntityId);
    return Response.json({ Success: true, Result: found.contacts });
  };
  return Object.assign(server, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, now: string, cursor: string | null, queriesLeft = 900): IngestContext {
  return { db, fetch, now, cursor, firstLoad: cursor === null, budget: { deadline: Date.now() + 60_000, queriesLeft } };
}

async function rows<T = Record<string, unknown>>(db: D1Database, sql: string): Promise<T[]> {
  return (await db.prepare(sql).all<T>()).results;
}

describe('saint-paul-permits', () => {
  it('runs daily', () => {
    expect(saintPaulPermits).toMatchObject({ id: 'saint-paul-permits', intervalHours: 24 });
  });

  it('maps a search row, its detail and its contacts', () => {
    const row = toSearchRow(SITE, SEARCH[0]);
    expect(row).toEqual({
      permit_number: 'DSIBLDRC-000001-2026',
      agency_id: 'city-saint-paul',
      city_name: 'Saint Paul',
      county_fips: '27123',
      permit_type: 'Residential Building Remodel by Licensed Contractor',
      work_type: 'Residential Remodel',
      status: 'issued',
      status_raw: 'Issued',
      applied_on: '2026-11-23',
      issued_on: '2026-12-06',
      finaled_on: null,
      expires_on: null,
      address: '100 EXAMPLE AVE',
      address_norm: '100 EXAMPLE AVE|SAINT PAUL',
      county_pin: '000000000001',
      state_pin: '27123-000000000001',
      detail_url: `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice#/permit/${CASE_1}`,
    });
    const mapped = toPermit(SITE, CASE_1, row, FIXTURE.permitdetail.Result, FIXTURE.contacts.Result);
    expect(mapped.row).toMatchObject({
      description: 'Example bathroom remodel',
      valuation_cents: 5000000,
      valuation_kind: 'estimated',
      contractor_name: 'Example Bathrooms LLC',
      contractor_name_norm: 'EXAMPLE BATHROOMS',
    });
    expect(mapped.contacts).toEqual([
      {
        role: 'applicant',
        roleRaw: 'Applicant',
        peopleRole: 'permit_applicant',
        name: 'Example Bathrooms LLC',
        isCompany: true,
        entityRef: '00000000-0000-4000-8000-0000000000e1',
      },
      {
        role: 'contractor',
        roleRaw: 'Contractor/Contracting Company',
        peopleRole: 'permit_contractor',
        name: 'Example Bathrooms LLC',
        isCompany: true,
        entityRef: '00000000-0000-4000-8000-0000000000e1',
      },
      {
        role: 'owner',
        roleRaw: 'Stated Property Owner',
        peopleRole: 'permit_owner',
        name: 'JOHN EXAMPLE',
        isCompany: false,
        entityRef: '00000000-0000-4000-8000-0000000000e3',
      },
    ]);
  });

  it('reads statuses, units, odd addresses and parcels, missing values and odd contacts', () => {
    const map = (overrides: Partial<SearchResult>) => toSearchRow(SITE, { ...SEARCH[0], ...overrides });
    expect(['Complete', 'Cancelled', 'Expired', 'In Review', 'Void', 'Hold', null].map((CaseStatus) => map({ CaseStatus }).status)).toEqual(
      ['finaled', 'cancelled', 'expired', 'applied', 'cancelled', 'other', 'other'],
    );
    const address = { ...SEARCH[0].Address, PreDirection: 'E', UnitOrSuite: '2B' };
    expect(map({ Address: address })).toMatchObject({ address: '100 E EXAMPLE AVE 2B', address_norm: '100 E EXAMPLE AVE|SAINT PAUL' });
    expect(map({ Address: { AddressLine2: 'UNIVERSITY', StreetTypeName: 'AVE' }, MainParcel: '1234' })).toMatchObject({
      address: 'UNIVERSITY AVE',
      address_norm: null,
      county_pin: '1234',
      state_pin: null,
    });
    expect(map({ Address: null, MainParcel: null, ApplyDate: null })).toMatchObject({
      address: null,
      address_norm: null,
      state_pin: null,
      applied_on: null,
    });
    expect(() => map({ CaseNumber: ' ' })).toThrow(`saint-paul-permits: case ${CASE_1} has no CaseNumber`);
    expect(() => map({ IssueDate: 'soon' })).toThrow('saint-paul-permits: DSIBLDRC-000001-2026 has an unreadable IssueDate "soon"');

    const row = map({});
    const contact = (overrides: Partial<Contact>) => ({ ...FIXTURE.contacts.Result[0], ...overrides });
    const odd = toPermit(SITE, CASE_1, row, { Description: null, Value: 0 }, [
      contact({ ContactTypeName: 'Architect', GlobalEntityName: '', FirstName: 'Ann', LastName: null, GlobalEntityId: null }),
      contact({ ContactTypeName: null, GlobalEntityName: null, FirstName: ' ', LastName: '' }),
      contact({ ContactTypeName: null, GlobalEntityName: 'Example Design Inc' }),
    ]);
    expect(odd.row).toMatchObject({ description: null, valuation_cents: null, valuation_kind: null, contractor_name: null });
    expect(odd.contacts).toEqual([
      { role: 'other', roleRaw: 'Architect', peopleRole: null, name: 'Ann', isCompany: false, entityRef: null },
      {
        role: 'other',
        roleRaw: null,
        peopleRole: null,
        name: 'Example Design Inc',
        isCompany: true,
        entityRef: '00000000-0000-4000-8000-0000000000e1',
      },
    ]);
    expect(toPermit(SITE, CASE_1, row, {}, []).row).toMatchObject({ valuation_cents: null, contractor_name_norm: null });
    expect(() => toPermit(SITE, CASE_1, row, { Value: '5' as unknown as number }, [])).toThrow(
      'saint-paul-permits: DSIBLDRC-000001-2026 has a non-numeric Value "5"',
    );
  });

  it('builds a permit-module search over one week, sorted by permit number', () => {
    const scan = { field: 'FinalDate' as const, from: '2026-11-22', to: '2026-12-06', page: 3 };
    expect(windowEnd(scan)).toBe('2026-11-28');
    expect(windowEnd({ ...scan, from: '2026-12-04' })).toBe('2026-12-06');
    const body = searchBody(scan) as Record<string, unknown>;
    expect(body).toMatchObject({
      SearchModule: 2,
      FilterModule: 2,
      PageNumber: 3,
      PageSize: 100,
      SortBy: 'PermitNumber.keyword',
      SortAscending: true,
      ProjectCriteria: {},
      PermitCriteria: {
        PermitTypeId: 'none',
        FinalDateFrom: '2026-11-22T00:00:00',
        FinalDateTo: '2026-11-28T00:00:00',
        PageNumber: 3,
        SortBy: 'PermitNumber.keyword',
      },
    });
    expect(advance(SITE, scan, 100)).toEqual({ ...scan, page: 4 });
    expect(advance(SITE, scan, 99)).toEqual({ ...scan, from: '2026-11-29', page: 1 });
    expect(advance(SITE, { ...scan, from: '2026-12-04' }, 0)).toBeNull();
    expect(() => advance(SITE, { ...scan, page: 100 }, 100)).toThrow('has over 10000 permits; shorten WINDOW_DAYS');
  });

  it('loads every permit issued since PAULIE went live, with its contacts and people_index rows', async () => {
    const db = createTestDb();
    const paulie = fakePaulie([
      permit(0),
      permit(1),
      permit(2),
      permit(0, { CaseId: 'old', CaseNumber: '25-000004', IssueDate: '2025-06-30T00:00:00', FinalDate: '2026-12-01T09:00:00' }),
    ]);
    const result = await saintPaulPermits.run(context(db, paulie.fetch, NOW, null));
    expect(result).toEqual({ done: true, cursor: JSON.stringify({ lastFullAt: NOW }), rowsChanged: 1 });
    const issued = paulie.searches.filter((s) => s.field === 'IssueDate');
    expect(issued[0]).toEqual({ field: 'IssueDate', from: '2025-07-01', to: '2025-07-07', page: 1 });
    expect(issued.at(-1)).toEqual({ field: 'IssueDate', from: '2026-12-01', to: '2026-12-06', page: 1 });
    expect(issued).toHaveLength(75);
    expect(paulie.searches.filter((s) => s.field === 'FinalDate')).toEqual([
      { field: 'FinalDate', from: '2026-11-22', to: '2026-11-28', page: 1 },
      { field: 'FinalDate', from: '2026-11-29', to: '2026-12-05', page: 1 },
      { field: 'FinalDate', from: '2026-12-06', to: '2026-12-06', page: 1 },
    ]);
    expect(paulie.details).toEqual([CASE_1]);
    expect(paulie.contacts).toEqual([CASE_1]);

    expect(await rows(db, 'SELECT * FROM permits')).toEqual([
      expect.objectContaining({
        source_id: 'saint-paul-permits',
        source_record_id: CASE_1,
        fetched_at: NOW,
        source_as_of: NOW,
        first_seen_at: NOW,
        changed_at: NOW,
        removed_at: null,
        permit_number: 'DSIBLDRC-000001-2026',
        issued_on: '2026-12-06',
        state_pin: '27123-000000000001',
        valuation_cents: 5000000,
        contractor_name: 'Example Bathrooms LLC',
      }),
    ]);
    expect(await rows(db, 'SELECT role, role_raw, name, name_norm, entity_ref FROM permit_contacts ORDER BY id')).toEqual([
      {
        role: 'applicant',
        role_raw: 'Applicant',
        name: 'Example Bathrooms LLC',
        name_norm: 'EXAMPLE BATHROOMS',
        entity_ref: '00000000-0000-4000-8000-0000000000e1',
      },
      {
        role: 'contractor',
        role_raw: 'Contractor/Contracting Company',
        name: 'Example Bathrooms LLC',
        name_norm: 'EXAMPLE BATHROOMS',
        entity_ref: '00000000-0000-4000-8000-0000000000e1',
      },
      {
        role: 'owner',
        role_raw: 'Stated Property Owner',
        name: 'JOHN EXAMPLE',
        name_norm: 'JOHN EXAMPLE',
        entity_ref: '00000000-0000-4000-8000-0000000000e3',
      },
    ]);
    expect(await rows(db, 'SELECT name, entity_kind, role, record_id, shared_key, source_as_of FROM people_index ORDER BY id')).toEqual([
      {
        name: 'Example Bathrooms LLC',
        entity_kind: 'business',
        role: 'permit_applicant',
        record_id: 1,
        shared_key: 'paulie:00000000-0000-4000-8000-0000000000e1',
        source_as_of: NOW,
      },
      {
        name: 'Example Bathrooms LLC',
        entity_kind: 'business',
        role: 'permit_contractor',
        record_id: 1,
        shared_key: 'paulie:00000000-0000-4000-8000-0000000000e1',
        source_as_of: NOW,
      },
      {
        name: 'JOHN EXAMPLE',
        entity_kind: 'unknown',
        role: 'permit_owner',
        record_id: 1,
        shared_key: 'paulie:00000000-0000-4000-8000-0000000000e3',
        source_as_of: NOW,
      },
    ]);
  });

  it('stores other contacts without a people_index row, and a contact without an entity id without a shared key', async () => {
    const db = createTestDb();
    const contacts: Contact[] = [
      { ContactTypeName: 'Architect', GlobalEntityName: 'Example Design Inc', FirstName: null, LastName: null, GlobalEntityId: 'g-1' },
      { ContactTypeName: 'Applicant', GlobalEntityName: '', FirstName: 'Ann', LastName: 'Sample', GlobalEntityId: null },
    ];
    const paulie = fakePaulie([{ ...permit(0), contacts }]);
    await saintPaulPermits.run(context(db, paulie.fetch, NOW, null));
    expect(await rows(db, 'SELECT role, role_raw, name, entity_ref FROM permit_contacts ORDER BY id')).toEqual([
      { role: 'other', role_raw: 'Architect', name: 'Example Design Inc', entity_ref: 'g-1' },
      { role: 'applicant', role_raw: 'Applicant', name: 'Ann Sample', entity_ref: null },
    ]);
    expect(await rows(db, 'SELECT name, entity_kind, role, shared_key FROM people_index')).toEqual([
      { name: 'Ann Sample', entity_kind: 'unknown', role: 'permit_applicant', shared_key: null },
    ]);
    expect(await rows(db, 'SELECT contractor_name FROM permits')).toEqual([{ contractor_name: null }]);
  });

  it('rescans the last 14 days daily, refetching only new or changed permits, and everything every 30 days', async () => {
    const db = createTestDb();
    const paulie = fakePaulie([permit(0), permit(0, { CaseId: 'case-b', CaseNumber: 'DSIBLDRC-000005-2026' })]);
    const loaded = await saintPaulPermits.run(context(db, paulie.fetch, NOW, null));

    paulie.searches = [];
    paulie.details = [];
    paulie.permits[0] = permit(0, { CaseStatus: 'Complete', FinalDate: '2026-12-07T10:00:00' });
    paulie.permits.push(permit(0, { CaseId: 'case-c', CaseNumber: 'DSIBLDRC-000006-2026', IssueDate: '2026-12-07T08:00:00' }));
    const daily = await saintPaulPermits.run(context(db, paulie.fetch, NEXT_DAY, loaded.cursor));
    expect(daily).toEqual({ done: true, cursor: loaded.cursor, rowsChanged: 2 });
    expect(paulie.searches.filter((s) => s.field === 'IssueDate')[0]).toMatchObject({ from: '2026-11-23' });
    expect(paulie.searches).toHaveLength(6);
    expect(paulie.details).toEqual([CASE_1, 'case-c']);
    expect(await rows(db, 'SELECT source_record_id, status, finaled_on, first_seen_at, changed_at FROM permits ORDER BY id')).toEqual([
      { source_record_id: CASE_1, status: 'finaled', finaled_on: '2026-12-07', first_seen_at: NOW, changed_at: NEXT_DAY },
      { source_record_id: 'case-b', status: 'issued', finaled_on: null, first_seen_at: NOW, changed_at: NOW },
      { source_record_id: 'case-c', status: 'issued', finaled_on: null, first_seen_at: NEXT_DAY, changed_at: NEXT_DAY },
    ]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM permit_contacts')).toEqual([{ n: 9 }]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM people_index')).toEqual([{ n: 9 }]);

    paulie.searches = [];
    paulie.details = [];
    const monthly = await saintPaulPermits.run(context(db, paulie.fetch, NEXT_MONTH, daily.cursor));
    expect(monthly).toEqual({ done: true, cursor: JSON.stringify({ lastFullAt: NEXT_MONTH }), rowsChanged: 0 });
    expect(paulie.searches[0]).toMatchObject({ field: 'IssueDate', from: '2025-07-01' });
    expect(paulie.details).toEqual([]);
  });

  it('pages a busy week and stops a run after its detail limit, resuming where it left off', async () => {
    const db = createTestDb();
    const paulie = fakePaulie(numbered(MAX_DETAILS_PER_RUN + 50, '2026-12-01'));
    const first = await saintPaulPermits.run(context(db, paulie.fetch, NOW, JSON.stringify({ lastFullAt: NOW })));
    expect(first).toMatchObject({ done: false, rowsChanged: MAX_DETAILS_PER_RUN });
    expect(JSON.parse(first.cursor as string).pass.scans[0]).toEqual({ field: 'IssueDate', from: '2026-11-29', to: '2026-12-06', page: 5 });

    paulie.searches = [];
    const second = await saintPaulPermits.run(context(db, paulie.fetch, NOW, first.cursor));
    expect(second).toEqual({ done: true, cursor: JSON.stringify({ lastFullAt: NOW }), rowsChanged: 50 });
    expect(paulie.searches[0]).toEqual({ field: 'IssueDate', from: '2026-11-29', to: '2026-12-05', page: 5 });
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM permits')).toEqual([{ n: MAX_DETAILS_PER_RUN + 50 }]);
  });

  it('stops inside a page when the budget runs out and rereads that page next time', async () => {
    const db = createTestDb();
    const paulie = fakePaulie([permit(0)]);
    const cursor = JSON.stringify({ lastFullAt: NOW });
    const paused = await saintPaulPermits.run(context(db, paulie.fetch, NOW, cursor, 1));
    expect(paused).toMatchObject({ done: false, rowsChanged: 0 });
    expect(JSON.parse(paused.cursor as string).pass.scans[0]).toEqual({
      field: 'IssueDate',
      from: '2026-12-06',
      to: '2026-12-06',
      page: 1,
    });
    expect(paulie.details).toEqual([]);

    paulie.searches = [];
    const resumed = await saintPaulPermits.run(context(db, paulie.fetch, NOW, paused.cursor));
    expect(resumed).toMatchObject({ done: true, rowsChanged: 1 });
    expect(paulie.searches[0]).toEqual({ field: 'IssueDate', from: '2026-12-06', to: '2026-12-06', page: 1 });
  });

  it('pauses when the query budget runs out', async () => {
    const db = createTestDb();
    const paulie = fakePaulie([permit(0)]);
    const paused = await saintPaulPermits.run(context(db, paulie.fetch, NOW, null, 0));
    expect(paused).toMatchObject({ done: false, rowsChanged: 0 });
    expect(JSON.parse(paused.cursor as string)).toMatchObject({ lastFullAt: null, pass: { full: true, startedAt: NOW } });
    expect(paulie.searches).toEqual([]);
    const resumed = await saintPaulPermits.run(context(db, paulie.fetch, NOW, paused.cursor));
    expect(resumed).toMatchObject({ done: true, rowsChanged: 1 });
  });

  it('fails with a named error instead of guessing', async () => {
    const db = createTestDb();
    const answer =
      (search: unknown, status = 200, other: unknown = { Success: true, Result: {} }): SourceFetch =>
      async (url) =>
        url.endsWith('/search/search') && !url.includes('contacts') ? Response.json(search, { status }) : Response.json(other);
    const page = (results: unknown[]) => ({ Success: true, Result: { EntityResults: results } });
    const run = (fetch: SourceFetch) => saintPaulPermits.run(context(db, fetch, NOW, null));
    const source = 'saint-paul-permits';
    await expect(run(answer({}, 503))).rejects.toThrow(`${source}: search answered HTTP 503`);
    await expect(run(answer({ Success: false, ErrorMessage: 'Bad search' }))).rejects.toThrow(`${source}: search failed: Bad search`);
    await expect(run(answer({ Success: true, Result: null }))).rejects.toThrow(`${source}: search failed`);
    await expect(run(answer({ Success: true, Result: {} }))).rejects.toThrow(`${source}: search answer has no EntityResults`);
    await expect(run(answer(page([{ ...SEARCH[0], CaseId: null }])))).rejects.toThrow(`${source}: a search result has no CaseId`);
    await expect(run(answer(page([SEARCH[0]])))).rejects.toThrow(`${source}: contacts of ${CASE_1} is not a list`);
  });
});
