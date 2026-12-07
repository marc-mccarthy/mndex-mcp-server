import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import {
  type CardDetail,
  category,
  FIRST_DATE,
  ingestSaintPaulLicenses,
  MAX_DETAILS_PER_RUN,
  MAX_WINDOW_ROWS,
  nextPage,
  PAGE_ROWS,
  type SearchResult,
  saintPaulLicenses,
  split,
  toHolder,
  toRow,
} from '../src/ingest/saint-paul-licenses.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

const FIXTURE: { search: { Result: { EntityResults: SearchResult[] } }; professional_license: { Result: CardDetail } } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'saint-paul-licenses.json'), 'utf8'),
);
const API = 'https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov';
const NOW = '2026-12-07T15:00:00Z';
const NEXT_DAY = '2026-12-08T15:00:00Z';
const MONTH_LATER = '2027-01-07T15:00:00Z';
const BISTRO = FIXTURE.search.Result.EntityResults[0];
const CARD = FIXTURE.search.Result.EntityResults[1];

const result = (base: SearchResult, overrides: Partial<SearchResult> = {}): SearchResult => ({ ...structuredClone(base), ...overrides });

interface Body {
  SearchModule: number;
  LicenseCriteria: { ApplicationDateFrom: string | null; ApplicationDateTo: string | null; PageNumber: number; PageSize: number };
}

function fakeSite(licenses: SearchResult[] = [result(BISTRO), result(CARD)]) {
  const state = {
    licenses,
    holder: structuredClone(FIXTURE.professional_license.Result) as CardDetail,
    total: null as number | null,
    windowTotal: (_from: string, _to: string, rows: number) => rows,
    windows: [] as string[],
    cards: [] as string[],
    fail: null as Response | null,
  };
  const fetch: SourceFetch = async (url, init) => {
    if (state.fail !== null) return state.fail.clone();
    if (url.startsWith(`${API}/licenses/professional/`)) {
      state.cards.push(url.slice(url.lastIndexOf('/') + 1));
      return Response.json({ Success: true, Result: state.holder });
    }
    expect(url).toBe(`${API}/search/search`);
    expect(init?.headers).toMatchObject({ tenantid: '1', tenantname: 'cityofstpaulmnprod' });
    const body = JSON.parse(init?.body as string) as Body;
    if (body.SearchModule === 1)
      return Response.json({ Success: true, Result: { EntityResults: [], LicensesFound: state.total ?? state.licenses.length } });
    const criteria = body.LicenseCriteria;
    const from = (criteria.ApplicationDateFrom as string).slice(0, 10);
    const to = (criteria.ApplicationDateTo as string).slice(0, 10);
    state.windows.push(`${from}..${to}#${criteria.PageNumber}`);
    const rows = state.licenses
      .filter((row) => row.ApplyDate !== null && row.ApplyDate.slice(0, 10) >= from && row.ApplyDate.slice(0, 10) <= to)
      .sort((a, b) => (a.CaseNumber as string).localeCompare(b.CaseNumber as string));
    const start = (criteria.PageNumber - 1) * criteria.PageSize;
    return Response.json({
      Success: true,
      Result: { EntityResults: rows.slice(start, start + criteria.PageSize), TotalFound: state.windowTotal(from, to, rows.length) },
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

function cards(count: number): SearchResult[] {
  return Array.from({ length: count }, (_, index) =>
    result(CARD, { CaseId: `card-${String(index).padStart(4, '0')}`, CaseNumber: String(80000 + index) }),
  );
}

describe('saint-paul-licenses', () => {
  it('runs daily', () => {
    expect(saintPaulLicenses).toMatchObject({ id: 'saint-paul-licenses', intervalHours: 24 });
  });

  it('maps a business license search row', () => {
    expect(toRow(BISTRO)).toEqual({
      license_number: 'DSIBLLIQ-900001-2025',
      agency_id: 'city-saint-paul',
      city_name: 'Saint Paul',
      county_fips: '27123',
      category: 'liquor',
      license_type: 'Liquor On-Sale',
      license_subtype: 'Liquor On Sale',
      name: 'Example Hospitality LLC',
      name_norm: 'EXAMPLE HOSPITALITY',
      dba_name: 'Example Bistro',
      dba_name_norm: 'EXAMPLE BISTRO',
      entity_form: 'Limited Liability Company',
      status: 'active',
      status_raw: 'Active',
      applied_on: '2025-09-16',
      issued_on: '2026-04-22',
      expires_on: '2027-04-22',
      address: '100 EXAMPLE AVE',
      address_norm: '100 EXAMPLE AVE|SAINT PAUL',
      zip: '55102',
      county_pin: '992822120001',
      state_pin: '27123-992822120001',
      tax_id: '9900001',
      business_ref: '00000000-0000-4000-8000-000000000201',
      details: JSON.stringify({ license_year: 2025, business_status: 'Active', business_opened_on: '2025-10-01' }),
      detail_url: 'https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice#/businessLicense/00000000-0000-4000-8000-000000000101',
    });
  });

  it('maps a competency card with its company address, not normalized, and no link', () => {
    expect(toRow(CARD)).toMatchObject({
      license_number: '90001',
      category: 'trade_card',
      license_subtype: 'Master Ventilation',
      name: 'Example Heating & Air',
      dba_name: null,
      entity_form: null,
      status: 'active',
      status_raw: 'Issued',
      applied_on: '2026-11-05',
      address: '200 SAMPLE AVE N',
      address_norm: null,
      county_pin: null,
      state_pin: null,
      tax_id: null,
      business_ref: null,
      details: null,
      detail_url: null,
    });
  });

  it('maps categories, statuses and odd values, and refuses unreadable ones', () => {
    expect(
      ['Food Establishment', 'Tobacco Sales', 'Rental Dwelling', 'Steam Competency Card', 'Pawn Shop', null].map((type) => category(type)),
    ).toEqual(['food', 'tobacco', 'rental', 'trade_card', 'other', 'other']);
    const map = (overrides: Partial<SearchResult>) => toRow(result(BISTRO, overrides));
    expect(map({ CaseStatus: 'Expired' }).status).toBe('expired');
    expect(map({ CaseStatus: 'Withdrawn' }).status).toBe('cancelled');
    expect(map({ CaseStatus: 'Revoked' })).toMatchObject({ status: 'other', status_raw: 'Revoked' });
    expect(map({ CaseStatus: null, Address: null, MainParcel: '12345' })).toMatchObject({
      status: 'other',
      address: null,
      address_norm: null,
      zip: null,
      county_pin: '12345',
      state_pin: null,
    });
    expect(map({ DBA: 'Example Hospitality' })).toMatchObject({ dba_name_norm: 'EXAMPLE HOSPITALITY' });
    expect(() => map({ IssueDate: 'soon' })).toThrow('saint-paul-licenses: DSIBLLIQ-900001-2025 has an unreadable IssueDate "soon"');
    expect(() => map({ CaseNumber: ' ' })).toThrow(`saint-paul-licenses: case ${BISTRO.CaseId} has no CaseNumber`);
  });

  it('reads a card holder from the detail', () => {
    expect(toHolder(FIXTURE.professional_license.Result)).toEqual({ name: 'PAT EXAMPLE', isPerson: true });
    expect(toHolder({ LicenseHolder: null, FirstName: 'Pat', MiddleName: ' ', LastName: 'Example' })).toEqual({
      name: 'Pat Example',
      isPerson: true,
    });
    expect(toHolder({ LicenseHolder: 'Example Heating LLC' })).toEqual({ name: 'Example Heating LLC', isPerson: false });
    expect(toHolder({})).toBeNull();
  });

  it('splits a window in two and refuses a single day over the limit', () => {
    expect(split({ from: '2026-01-01', to: '2026-01-10', page: 1 }, 12_000)).toEqual([
      { from: '2026-01-01', to: '2026-01-05', page: 1 },
      { from: '2026-01-06', to: '2026-01-10', page: 1 },
    ]);
    expect(split({ from: '2026-01-01', to: '2026-01-02', page: 1 }, 12_000)).toEqual([
      { from: '2026-01-01', to: '2026-01-01', page: 1 },
      { from: '2026-01-02', to: '2026-01-02', page: 1 },
    ]);
    expect(() => split({ from: '2026-01-01', to: '2026-01-01', page: 1 }, 12_000)).toThrow(
      'saint-paul-licenses: 12000 licenses applied for on 2026-01-01 reaches the 10000-row search limit',
    );
    const window = { from: '2026-01-01', to: '2026-01-31', page: 1 };
    expect(nextPage(window, PAGE_ROWS - 1)).toBeNull();
    expect(nextPage(window, PAGE_ROWS)).toEqual({ ...window, page: 2 });
    expect(() => nextPage({ ...window, page: MAX_WINDOW_ROWS / PAGE_ROWS }, PAGE_ROWS)).toThrow(
      'saint-paul-licenses: 2026-01-01 to 2026-01-31 grew past 10000 licenses during the scan',
    );
  });

  it('loads every license on the first run, with the card holder and people_index rows', async () => {
    const db = createTestDb();
    const site = fakeSite();
    const run = await ingestSaintPaulLicenses(context(db, site.fetch, NOW, null));
    expect(run).toEqual({ done: true, cursor: JSON.stringify({ lastFullAt: NOW }), rowsChanged: 2 });
    expect(site.windows).toEqual([`${FIRST_DATE}..2026-12-08#1`]);
    expect(site.cards).toEqual([CARD.CaseId]);
    // The search sorts by license number, so the card (90001) comes first.
    expect(
      await rows(db, 'SELECT source_record_id, license_number, category, fetched_at, first_seen_at FROM business_licenses ORDER BY id'),
    ).toEqual([
      { source_record_id: CARD.CaseId, license_number: '90001', category: 'trade_card', fetched_at: NOW, first_seen_at: NOW },
      { source_record_id: BISTRO.CaseId, license_number: 'DSIBLLIQ-900001-2025', category: 'liquor', fetched_at: NOW, first_seen_at: NOW },
    ]);
    expect(await rows(db, 'SELECT source_id, role, name, name_norm, address FROM license_contacts')).toEqual([
      { source_id: 'saint-paul-licenses', role: 'holder', name: 'PAT EXAMPLE', name_norm: 'PAT EXAMPLE', address: null },
    ]);
    expect(await rows(db, 'SELECT name, entity_kind, role, shared_key, source_as_of FROM people_index ORDER BY id')).toEqual([
      { name: 'Example Heating & Air', entity_kind: 'unknown', role: 'business_licensee', shared_key: null, source_as_of: NOW },
      { name: 'PAT EXAMPLE', entity_kind: 'person', role: 'card_holder', shared_key: null, source_as_of: NOW },
      {
        name: 'Example Hospitality LLC',
        entity_kind: 'business',
        role: 'business_licensee',
        shared_key: 'stp-business:00000000-0000-4000-8000-000000000201',
        source_as_of: NOW,
      },
      {
        name: 'Example Bistro',
        entity_kind: 'unknown',
        role: 'business_dba',
        shared_key: 'stp-business:00000000-0000-4000-8000-000000000201',
        source_as_of: NOW,
      },
    ]);
  });

  it('indexes a holder named only as a company as a business, and skips names that normalize to nothing', async () => {
    const db = createTestDb();
    const site = fakeSite([result(BISTRO, { CompanyName: '-', DBA: null }), result(CARD)]);
    site.holder = { LicenseHolder: 'Example Heating LLC' };
    await ingestSaintPaulLicenses(context(db, site.fetch, NOW, null));
    expect(await rows(db, 'SELECT name, entity_kind, role FROM people_index ORDER BY id')).toEqual([
      { name: 'Example Heating & Air', entity_kind: 'unknown', role: 'business_licensee' },
      { name: 'Example Heating LLC', entity_kind: 'business', role: 'card_holder' },
    ]);
  });

  it('indexes only the DBA of a license with no company name', async () => {
    const db = createTestDb();
    const site = fakeSite([result(BISTRO, { CompanyName: null })]);
    await ingestSaintPaulLicenses(context(db, site.fetch, NOW, null));
    expect(await rows(db, 'SELECT name, dba_name FROM business_licenses')).toEqual([{ name: null, dba_name: 'Example Bistro' }]);
    expect(await rows(db, 'SELECT name, role FROM people_index ORDER BY id')).toEqual([{ name: 'Example Bistro', role: 'business_dba' }]);
  });

  it('reads the last 45 days daily, marks unchanged rows seen and refetches only changed cards', async () => {
    const db = createTestDb();
    const site = fakeSite();
    const first = await ingestSaintPaulLicenses(context(db, site.fetch, NOW, null));
    site.windows.length = 0;
    site.cards.length = 0;
    const second = await ingestSaintPaulLicenses(context(db, site.fetch, NEXT_DAY, first.cursor));
    expect(second).toEqual({ done: true, cursor: JSON.stringify({ lastFullAt: NOW }), rowsChanged: 0 });
    expect(site.windows).toEqual(['2026-10-24..2026-12-09#1']);
    expect(site.cards).toEqual([]);
    expect(await rows(db, `SELECT fetched_at, changed_at FROM business_licenses WHERE source_record_id = '${CARD.CaseId}'`)).toEqual([
      { fetched_at: NEXT_DAY, changed_at: NOW },
    ]);

    site.licenses[1] = result(CARD, { CaseStatus: 'Expired' });
    site.holder = { ...site.holder, LicenseHolder: 'PAT Q EXAMPLE' };
    const third = await ingestSaintPaulLicenses(context(db, site.fetch, '2026-12-09T15:00:00Z', second.cursor));
    expect(third.rowsChanged).toBe(1);
    expect(site.cards).toEqual([CARD.CaseId]);
    expect(await rows(db, 'SELECT name FROM license_contacts')).toEqual([{ name: 'PAT Q EXAMPLE' }]);
    expect(await rows(db, "SELECT name FROM people_index WHERE role = 'card_holder'")).toEqual([{ name: 'PAT Q EXAMPLE' }]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM people_index')).toEqual([{ n: 4 }]);
  });

  it('marks licenses gone from a monthly full pass removed and restores them when they return', async () => {
    const db = createTestDb();
    const site = fakeSite();
    const first = await ingestSaintPaulLicenses(context(db, site.fetch, NOW, null));
    site.licenses.pop();
    const full = await ingestSaintPaulLicenses(context(db, site.fetch, MONTH_LATER, first.cursor));
    expect(full).toEqual({ done: true, cursor: JSON.stringify({ lastFullAt: MONTH_LATER }), rowsChanged: 1 });
    expect(await rows(db, 'SELECT source_record_id, removed_at FROM business_licenses ORDER BY id')).toEqual([
      { source_record_id: CARD.CaseId, removed_at: MONTH_LATER },
      { source_record_id: BISTRO.CaseId, removed_at: null },
    ]);
    expect(await rows(db, "SELECT removed_at FROM people_index WHERE role = 'card_holder'")).toEqual([{ removed_at: MONTH_LATER }]);

    site.licenses.push(result(CARD));
    site.cards.length = 0;
    // The next full pass reads the card again; its row is unchanged, so changed_at stays.
    const back = '2027-02-07T15:00:00Z';
    await ingestSaintPaulLicenses(context(db, site.fetch, back, full.cursor));
    expect(site.cards).toEqual([CARD.CaseId]);
    expect(await rows(db, `SELECT removed_at, changed_at FROM business_licenses WHERE source_record_id = '${CARD.CaseId}'`)).toEqual([
      { removed_at: null, changed_at: NOW },
    ]);
    expect(await rows(db, "SELECT removed_at FROM people_index WHERE role = 'card_holder'")).toEqual([{ removed_at: null }]);
  });

  it('refuses to mark licenses removed when the full pass saw fewer than the search lists', async () => {
    const db = createTestDb();
    const site = fakeSite();
    site.total = 3;
    await expect(ingestSaintPaulLicenses(context(db, site.fetch, NOW, null))).rejects.toThrow(
      'saint-paul-licenses: the full pass saw 2 of 3 licenses (some may have no application date); refusing to mark the rest removed',
    );
    site.total = 0;
    await expect(ingestSaintPaulLicenses(context(db, site.fetch, NOW, null))).rejects.toThrow(
      'saint-paul-licenses: license count answer has no LicensesFound',
    );
  });

  it('splits windows over the search limit, oldest first', async () => {
    const db = createTestDb();
    const site = fakeSite();
    // Any window over 30,000 days reports the row limit: the 46,362-day first window splits once.
    site.windowTotal = (from, to, count) => (Date.parse(to) - Date.parse(from) > 30_000 * 24 * 3600 * 1000 ? MAX_WINDOW_ROWS : count);
    const run = await ingestSaintPaulLicenses(context(db, site.fetch, NOW, null));
    expect(run.done).toBe(true);
    expect(site.windows).toEqual([`${FIRST_DATE}..2026-12-08#1`, `${FIRST_DATE}..1963-06-21#1`, '1963-06-22..2026-12-08#1']);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM business_licenses')).toEqual([{ n: 2 }]);
  });

  it('pages through a window and resumes across runs when out of queries or card detail calls', async () => {
    const db = createTestDb();
    const site = fakeSite(cards(MAX_DETAILS_PER_RUN + 50));
    const first = await ingestSaintPaulLicenses(context(db, site.fetch, NOW, null));
    expect(first.done).toBe(false);
    expect(site.cards).toHaveLength(MAX_DETAILS_PER_RUN);
    expect(site.windows).toEqual([1, 2, 3, 4].map((page) => `${FIRST_DATE}..2026-12-08#${page}`));
    const second = await ingestSaintPaulLicenses(context(db, site.fetch, NOW, first.cursor));
    expect(second).toMatchObject({ done: true, rowsChanged: 50 });
    expect(site.cards).toHaveLength(MAX_DETAILS_PER_RUN + 50);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM license_contacts')).toEqual([{ n: MAX_DETAILS_PER_RUN + 50 }]);

    const fresh = createTestDb();
    const paused = await ingestSaintPaulLicenses(context(fresh, fakeSite().fetch, NOW, null, 0));
    expect(paused).toEqual({
      done: false,
      cursor: JSON.stringify({
        lastFullAt: null,
        pass: { full: true, startedAt: NOW, windows: [{ from: FIRST_DATE, to: '2026-12-08', page: 1 }] },
      }),
      rowsChanged: 0,
    });
  });

  it('stops part way through a page when the card detail calls run out and rereads it next run', async () => {
    const db = createTestDb();
    const businesses = Array.from({ length: 50 }, (_, index) =>
      result(BISTRO, { CaseId: `business-${index}`, CaseNumber: String(index).padStart(5, '0') }),
    );
    const site = fakeSite([...businesses, ...cards(460)]);
    const first = await ingestSaintPaulLicenses(context(db, site.fetch, NOW, null));
    expect(first.done).toBe(false);
    expect(JSON.parse(first.cursor as string).pass.windows).toEqual([{ from: FIRST_DATE, to: '2026-12-08', page: 5 }]);
    expect(site.cards).toHaveLength(MAX_DETAILS_PER_RUN);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM business_licenses')).toEqual([{ n: 450 }]);
    const second = await ingestSaintPaulLicenses(context(db, site.fetch, NOW, first.cursor));
    expect(second).toMatchObject({ done: true, rowsChanged: 60 });
    expect(new Set(site.cards).size).toBe(460);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM license_contacts')).toEqual([{ n: 460 }]);
  });

  it('fails clearly on bad answers', async () => {
    const run = (fail: Response) => {
      const site = fakeSite();
      site.fail = fail;
      return ingestSaintPaulLicenses(context(createTestDb(), site.fetch, NOW, null));
    };
    const search = `search ${FIRST_DATE} to 2026-12-08`;
    await expect(run(new Response('', { status: 503 }))).rejects.toThrow(`saint-paul-licenses: ${search} answered HTTP 503`);
    await expect(run(Response.json({ Success: false, ErrorMessage: 'Index down' }))).rejects.toThrow(
      `saint-paul-licenses: ${search} failed: Index down`,
    );
    await expect(run(Response.json({ Success: true, Result: null }))).rejects.toThrow(`saint-paul-licenses: ${search} failed`);
    await expect(run(Response.json({ Success: true, Result: {} }))).rejects.toThrow(
      'saint-paul-licenses: search answer has no EntityResults',
    );
    await expect(run(Response.json({ Success: true, Result: { EntityResults: [] } }))).rejects.toThrow(
      'saint-paul-licenses: search answer has no TotalFound',
    );

    const site = fakeSite();
    const cardFail: SourceFetch = async (url, init) =>
      url.includes('/licenses/professional/') ? new Response('', { status: 412 }) : site.fetch(url, init);
    await expect(ingestSaintPaulLicenses(context(createTestDb(), cardFail, NOW, null))).rejects.toThrow(
      `saint-paul-licenses: card ${CARD.CaseId} answered HTTP 412`,
    );
    site.licenses[0] = result(BISTRO, { CaseId: null });
    await expect(ingestSaintPaulLicenses(context(createTestDb(), site.fetch, NOW, null))).rejects.toThrow(
      'saint-paul-licenses: a search result has no CaseId',
    );
  });
});
