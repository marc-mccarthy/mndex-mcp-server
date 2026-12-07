import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  category,
  MAX_CONTACT_CALLS_PER_RUN,
  PAGE_ROWS,
  type SearchResult,
  searchBody,
  toContacts,
  toRow,
} from '../src/ingest/energov-licenses.js';
import type { Contact } from '../src/ingest/energov-permits.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { SITE, shakopeeLicenses } from '../src/ingest/shakopee-licenses.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

const FIXTURE: { search: { Result: { EntityResults: SearchResult[] } }; contacts: { Result: Contact[] } } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'shakopee-licenses.json'), 'utf8'),
);
const API = 'https://shakopeemn-energovpub.tylerhost.net/apps/selfservice/api/energov';
const NOW = '2026-12-07T15:00:00Z';
const LATER = '2026-12-07T16:00:00Z';
const NEXT_DAY = '2026-12-08T15:00:00Z';
const [RENTAL, LIQUOR, DOG] = FIXTURE.search.Result.EntityResults;

const result = (base: SearchResult, overrides: Partial<SearchResult> = {}): SearchResult => ({ ...structuredClone(base), ...overrides });

interface Body {
  SearchModule: number;
  FilterModule: number;
  LicenseCriteria: { PageNumber: number; PageSize: number; SortBy: string };
}

function fakeSite(licenses: SearchResult[] = [result(RENTAL), result(LIQUOR), result(DOG)]) {
  const state = {
    licenses,
    contacts: structuredClone(FIXTURE.contacts.Result),
    extraTotal: 0,
    pages: [] as number[],
    contactCalls: [] as string[],
    fail: null as Response | null,
    onContact: null as (() => void) | null,
    contactsAnswer: null as unknown,
  };
  const fetch: SourceFetch = async (url, init) => {
    if (state.fail !== null) return state.fail.clone();
    expect(init?.headers).toMatchObject({ tenantid: '1', tenantname: 'ShakopeeMNProd', 'tyler-tenanturl': 'ShakopeeMNProd' });
    const body = JSON.parse(init?.body as string);
    if (url === `${API}/entity/contacts/search/search`) {
      expect(body).toMatchObject({ ModuleId: 8, PageNumber: 1 });
      state.contactCalls.push(body.EntityId);
      state.onContact?.();
      return Response.json(state.contactsAnswer ?? { Success: true, Result: state.contacts });
    }
    expect(url).toBe(`${API}/search/search`);
    const search = body as Body;
    expect(search).toMatchObject({ SearchModule: 1, FilterModule: 10 });
    const { PageNumber, PageSize } = search.LicenseCriteria;
    state.pages.push(PageNumber);
    const rows = [...state.licenses].sort((a, b) => (a.CaseNumber as string).localeCompare(b.CaseNumber as string));
    const start = (PageNumber - 1) * PageSize;
    return Response.json({
      Success: true,
      Result: { EntityResults: rows.slice(start, start + PageSize), TotalFound: rows.length + state.extraTotal },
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

function rentals(count: number): SearchResult[] {
  return Array.from({ length: count }, (_, index) =>
    result(RENTAL, { CaseId: `rent-${String(index).padStart(4, '0')}`, CaseNumber: `RENT-${String(100000 + index)}-2026` }),
  );
}

describe('shakopee-licenses', () => {
  it('runs daily on the Shakopee ePortal', () => {
    expect(shakopeeLicenses).toMatchObject({ id: 'shakopee-licenses', intervalHours: 24 });
    expect(SITE).toMatchObject({ tenant: 'ShakopeeMNProd', countyFips: '27139', pinDigits: 9, sharedKeyPrefix: 'shakopee-energov' });
  });

  it('asks for every license, sorted by number', () => {
    expect(searchBody(3)).toMatchObject({
      Keyword: '',
      SearchModule: 1,
      FilterModule: 10,
      LicenseCriteria: { PageNumber: 3, PageSize: PAGE_ROWS, SortBy: 'LicenseNumber.keyword', SortAscending: true },
      PageNumber: 3,
    });
  });

  it('maps a rental license search row', () => {
    expect(toRow(SITE, RENTAL)).toEqual({
      license_number: 'RENT-900001-2026',
      agency_id: 'city-shakopee',
      city_name: 'Shakopee',
      county_fips: '27139',
      category: 'rental',
      license_type: 'Rental Housing License (Single Family/Townhouse/Manufactured Home)',
      license_subtype: 'Single Family/Townhouse/Manufacture Home',
      name: 'Example Properties LLC',
      name_norm: 'EXAMPLE PROPERTIES',
      dba_name: null,
      dba_name_norm: null,
      entity_form: 'Rental License',
      status: 'active',
      status_raw: 'Issued',
      applied_on: '2026-12-03',
      issued_on: '2026-12-04',
      expires_on: '2027-11-10',
      address: '100 Example Avenue',
      address_norm: '100 EXAMPLE AVE|SHAKOPEE',
      zip: '55379',
      county_pin: '279990010',
      state_pin: '27139-279990010',
      tax_id: null,
      business_ref: '00000000-0000-4000-8000-000000000401',
      details: JSON.stringify({ license_year: 2026, business_status: 'In Review' }),
      detail_url: 'https://shakopeemn-energovpub.tylerhost.net/apps/selfservice#/businessLicense/00000000-0000-4000-8000-000000000301',
    });
  });

  it('maps a pending liquor license without its placeholder expiry', () => {
    expect(toRow(SITE, LIQUOR)).toMatchObject({
      category: 'liquor',
      name_norm: 'SAMPLE TAPROOM',
      dba_name: 'Sample Taproom',
      status: 'pending',
      status_raw: 'Fees Due',
      issued_on: null,
      expires_on: null,
      address: null,
      address_norm: null,
      zip: null,
      state_pin: null,
    });
  });

  it('maps statuses, categories by type or number prefix, and refuses unreadable values', () => {
    const map = (overrides: Partial<SearchResult>) => toRow(SITE, result(RENTAL, overrides));
    expect(
      ['Submitted - Online', 'In Review', 'Fees Paid', 'Expired', 'Void', 'Revoked', null].map((s) => map({ CaseStatus: s }).status),
    ).toEqual(['pending', 'pending', 'pending', 'expired', 'cancelled', 'other', 'other']);
    expect(category('Mobile Food Unit', 'FOOD-1-2026')).toBe('food');
    expect(category('Retail Registration - Lower Potency Hemp', 'CRR-1-2026')).toBe('other');
    expect(['RENT-1', 'LIQ-003434-', 'food-2', 'TOW-3', '12345'].map((number) => category(null, number))).toEqual([
      'rental',
      'liquor',
      'food',
      'other',
      'other',
    ]);
    expect(map({ CaseType: null, CaseNumber: 'LIQ-000001-2026' }).category).toBe('liquor');
    expect(map({ MainParcel: '27999001' }).state_pin).toBeNull();
    expect(() => map({ ApplyDate: 'soon' })).toThrow('shakopee-licenses: RENT-900001-2026 has an unreadable ApplyDate "soon"');
    expect(() => map({ CaseNumber: null })).toThrow(`shakopee-licenses: case ${RENTAL.CaseId} has no CaseNumber`);
  });

  it('maps owner, applicant and other contacts, once per role and name', () => {
    const contacts = FIXTURE.contacts.Result;
    expect(toContacts([...contacts, structuredClone(contacts[1])])).toEqual([
      { role: 'applicant', roleRaw: 'Applicant', name: 'Pat Example', isCompany: false, entityRef: '00000000-0000-4000-8000-000000000601' },
      { role: 'owner', roleRaw: 'Owner', name: 'Pat Example', isCompany: false, entityRef: '00000000-0000-4000-8000-000000000601' },
      {
        role: 'other',
        roleRaw: 'Rental Manager',
        name: 'Sample Management LLC',
        isCompany: true,
        entityRef: '00000000-0000-4000-8000-000000000602',
      },
    ]);
    expect(toContacts([{ ...contacts[0], FirstName: '', LastName: ' ', GlobalEntityName: null }])).toEqual([]);
  });

  it('loads business licenses with contacts and people_index rows, skipping dog licenses', async () => {
    const db = createTestDb();
    const site = fakeSite();
    expect(await shakopeeLicenses.run(context(db, site.fetch, NOW, null))).toEqual({ done: true, cursor: null, rowsChanged: 2 });
    expect(site.pages).toEqual([1]);
    expect(site.contactCalls).toEqual([LIQUOR.CaseId, RENTAL.CaseId]);
    expect(await rows(db, 'SELECT source_record_id, license_number, removed_at FROM business_licenses ORDER BY license_number')).toEqual([
      { source_record_id: LIQUOR.CaseId, license_number: 'LIQUOR-900002-2026', removed_at: null },
      { source_record_id: RENTAL.CaseId, license_number: 'RENT-900001-2026', removed_at: null },
    ]);
    expect(
      await rows(
        db,
        `SELECT c.role, c.role_raw, c.name, c.name_norm, c.address FROM license_contacts c JOIN business_licenses l
         ON l.id = c.business_license_id WHERE l.source_record_id = '${RENTAL.CaseId}' ORDER BY c.id`,
      ),
    ).toEqual([
      { role: 'applicant', role_raw: 'Applicant', name: 'Pat Example', name_norm: 'PAT EXAMPLE', address: null },
      { role: 'owner', role_raw: 'Owner', name: 'Pat Example', name_norm: 'PAT EXAMPLE', address: null },
      { role: 'other', role_raw: 'Rental Manager', name: 'Sample Management LLC', name_norm: 'SAMPLE MANAGEMENT', address: null },
    ]);
    expect(
      await rows(
        db,
        `SELECT p.name, p.entity_kind, p.role, p.shared_key, p.source_id, p.source_as_of FROM people_index p
         JOIN business_licenses l ON l.id = p.record_id AND p.record_table = 'business_licenses'
         WHERE l.source_record_id = '${RENTAL.CaseId}' ORDER BY p.id`,
      ),
    ).toEqual([
      {
        name: 'Example Properties LLC',
        entity_kind: 'business',
        role: 'business_licensee',
        shared_key: 'shakopee-energov-business:00000000-0000-4000-8000-000000000401',
        source_id: 'shakopee-licenses',
        source_as_of: NOW,
      },
      {
        name: 'Pat Example',
        entity_kind: 'unknown',
        role: 'license_applicant',
        shared_key: 'shakopee-energov:00000000-0000-4000-8000-000000000601',
        source_id: 'shakopee-licenses',
        source_as_of: NOW,
      },
      {
        name: 'Pat Example',
        entity_kind: 'unknown',
        role: 'license_owner',
        shared_key: 'shakopee-energov:00000000-0000-4000-8000-000000000601',
        source_id: 'shakopee-licenses',
        source_as_of: NOW,
      },
    ]);
    const liquorPeople = await rows(
      db,
      `SELECT p.name, p.role FROM people_index p JOIN business_licenses l ON l.id = p.record_id
       WHERE l.source_record_id = '${LIQUOR.CaseId}' AND p.role IN ('business_licensee', 'business_dba') ORDER BY p.id`,
    );
    // The DBA normalizes to the company name, so it gets no row of its own.
    expect(liquorPeople).toEqual([{ name: 'Sample Taproom LLC.', role: 'business_licensee' }]);
  });

  it('changes nothing on a rerun and fetches contacts only for a changed license', async () => {
    const db = createTestDb();
    const site = fakeSite();
    await shakopeeLicenses.run(context(db, site.fetch, NOW, null));
    const before = await rows(db, 'SELECT id, content_hash, changed_at FROM business_licenses ORDER BY id');
    site.contactCalls.length = 0;
    expect(await shakopeeLicenses.run(context(db, site.fetch, NEXT_DAY, null))).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(site.contactCalls).toEqual([]);
    expect(await rows(db, 'SELECT id, content_hash, changed_at FROM business_licenses ORDER BY id')).toEqual(before);
    expect(await rows(db, 'SELECT DISTINCT fetched_at FROM business_licenses')).toEqual([{ fetched_at: NEXT_DAY }]);

    site.licenses[0] = result(RENTAL, { CaseStatus: 'Expired' });
    site.contacts = site.contacts.slice(0, 2);
    const later = '2026-12-09T15:00:00Z';
    expect(await shakopeeLicenses.run(context(db, site.fetch, later, null))).toEqual({ done: true, cursor: null, rowsChanged: 1 });
    expect(site.contactCalls).toEqual([RENTAL.CaseId]);
    expect(await rows(db, `SELECT status, changed_at FROM business_licenses WHERE source_record_id = '${RENTAL.CaseId}'`)).toEqual([
      { status: 'expired', changed_at: later },
    ]);
    expect(
      await rows(
        db,
        `SELECT c.role FROM license_contacts c JOIN business_licenses l ON l.id = c.business_license_id
         WHERE l.source_record_id = '${RENTAL.CaseId}' ORDER BY c.id`,
      ),
    ).toEqual([{ role: 'applicant' }, { role: 'owner' }]);
  });

  it('marks a license the search drops removed, with its people_index rows, and restores it when it returns', async () => {
    const db = createTestDb();
    const site = fakeSite();
    await shakopeeLicenses.run(context(db, site.fetch, NOW, null));
    site.licenses = [result(RENTAL), result(DOG)];
    expect(await shakopeeLicenses.run(context(db, site.fetch, NEXT_DAY, null))).toEqual({ done: true, cursor: null, rowsChanged: 1 });
    const removed = `SELECT l.removed_at AS license, MIN(p.removed_at) AS people FROM business_licenses l
      JOIN people_index p ON p.record_id = l.id AND p.record_table = 'business_licenses' WHERE l.source_record_id = '${LIQUOR.CaseId}'`;
    expect(await rows(db, removed)).toEqual([{ license: NEXT_DAY, people: NEXT_DAY }]);
    expect(
      await db.prepare('SELECT removed_at FROM business_licenses WHERE source_record_id = ?').bind(RENTAL.CaseId).first('removed_at'),
    ).toBeNull();

    site.licenses.push(result(LIQUOR));
    site.contactCalls.length = 0;
    const later = '2026-12-09T15:00:00Z';
    await shakopeeLicenses.run(context(db, site.fetch, later, null));
    expect(site.contactCalls).toEqual([LIQUOR.CaseId]);
    expect(await rows(db, removed)).toEqual([{ license: null, people: null }]);
  });

  it('pages through the search and resumes from its cursor when the contact calls run out', async () => {
    const db = createTestDb();
    const count = MAX_CONTACT_CALLS_PER_RUN + 50;
    const site = fakeSite(rentals(count));
    const first = await shakopeeLicenses.run(context(db, site.fetch, NOW, null));
    expect(first.done).toBe(false);
    expect(JSON.parse(first.cursor as string)).toEqual({ startedAt: NOW, page: 5, skipped: 0, restarts: 0 });
    expect(site.contactCalls).toHaveLength(MAX_CONTACT_CALLS_PER_RUN);
    expect(site.pages).toEqual([1, 2, 3, 4]);

    site.pages.length = 0;
    expect(await shakopeeLicenses.run(context(db, site.fetch, LATER, first.cursor))).toEqual({ done: true, cursor: null, rowsChanged: 50 });
    expect(site.pages).toEqual([5]);
    expect(site.contactCalls).toHaveLength(count);
    expect(await db.prepare('SELECT count(*) AS n FROM business_licenses WHERE removed_at IS NULL').first('n')).toBe(count);
  });

  it('stops after a full last page when the search lists no more rows', async () => {
    const db = createTestDb();
    const site = fakeSite(rentals(PAGE_ROWS * 2));
    expect(await shakopeeLicenses.run(context(db, site.fetch, NOW, null))).toMatchObject({ done: true, cursor: null });
    expect(site.pages).toEqual([1, 2]);
  });

  it('pauses on its page when the tick has no queries left', async () => {
    const db = createTestDb();
    const site = fakeSite();
    const out = context(db, site.fetch, NOW, null, 0);
    expect(await shakopeeLicenses.run(out)).toEqual({
      done: false,
      cursor: JSON.stringify({ startedAt: NOW, page: 1, skipped: 0, restarts: 0 }),
      rowsChanged: 0,
    });
    expect(site.pages).toEqual([]);

    const tight = context(db, site.fetch, NOW, null, 1);
    const paused = await shakopeeLicenses.run(tight);
    expect(paused).toMatchObject({ done: false });
    expect(site.contactCalls).toEqual([]);
    expect(JSON.parse(paused.cursor as string)).toMatchObject({ page: 1, skipped: 0 });
  });

  it('stores the licenses it fetched when the contact calls run out mid-page, then rereads the page', async () => {
    const db = createTestDb();
    const stored = 35;
    const site = fakeSite(rentals(stored));
    await shakopeeLicenses.run(context(db, site.fetch, NOW, null));
    const count = 505;
    site.licenses = rentals(count);
    site.contactCalls.length = 0;
    site.pages.length = 0;
    const paused = await shakopeeLicenses.run(context(db, site.fetch, LATER, null));
    expect(paused).toEqual({
      done: false,
      cursor: JSON.stringify({ startedAt: LATER, page: 5, skipped: 0, restarts: 0 }),
      rowsChanged: MAX_CONTACT_CALLS_PER_RUN,
    });
    expect(site.pages).toEqual([1, 2, 3, 4, 5]);
    expect(site.contactCalls).toHaveLength(MAX_CONTACT_CALLS_PER_RUN);
    expect(await db.prepare('SELECT count(*) AS n FROM business_licenses').first('n')).toBe(stored + MAX_CONTACT_CALLS_PER_RUN);

    site.contactCalls.length = 0;
    site.pages.length = 0;
    expect(await shakopeeLicenses.run(context(db, site.fetch, NEXT_DAY, paused.cursor))).toEqual({
      done: true,
      cursor: null,
      rowsChanged: count - stored - MAX_CONTACT_CALLS_PER_RUN,
    });
    expect(site.pages).toEqual([5, 6]);
    expect(site.contactCalls).toHaveLength(count - stored - MAX_CONTACT_CALLS_PER_RUN);
    expect(await db.prepare('SELECT count(*) AS n FROM business_licenses WHERE removed_at IS NULL').first('n')).toBe(count);
  });

  it('stores the licenses it fetched when the tick runs out of time mid-page', async () => {
    const db = createTestDb();
    const site = fakeSite();
    const tick = context(db, site.fetch, NOW, null);
    site.onContact = () => {
      tick.budget.deadline = 0;
    };
    expect(await shakopeeLicenses.run(tick)).toEqual({
      done: false,
      cursor: JSON.stringify({ startedAt: NOW, page: 1, skipped: 0, restarts: 0 }),
      rowsChanged: 1,
    });
    expect(site.contactCalls).toEqual([LIQUOR.CaseId]);
    site.onContact = null;
    await shakopeeLicenses.run(context(db, site.fetch, LATER, JSON.stringify({ startedAt: NOW, page: 1, skipped: 0, restarts: 0 })));
    expect(site.contactCalls).toEqual([LIQUOR.CaseId, RENTAL.CaseId]);
  });

  it('writes a different DBA, contacts without an entity id and a company owner, and keys without a business id', async () => {
    const db = createTestDb();
    const site = fakeSite([
      result(LIQUOR, {
        DBA: 'Corner Pub',
        BusinessId: null,
        MainParcel: null,
        LicenseYear: null,
        BusinessStatus: null,
      }),
      result(DOG),
    ]);
    site.contacts = [
      { ...FIXTURE.contacts.Result[1], GlobalEntityName: 'Sample Holdings LLC', FirstName: '', LastName: '' },
      { ...FIXTURE.contacts.Result[0], GlobalEntityId: null },
    ];
    await shakopeeLicenses.run(context(db, site.fetch, NOW, null));
    expect(await rows(db, 'SELECT details, state_pin, county_pin FROM business_licenses')).toEqual([
      { details: null, state_pin: null, county_pin: null },
    ]);
    expect(await rows(db, 'SELECT name, entity_kind, role, shared_key FROM people_index ORDER BY id')).toEqual([
      { name: 'Sample Taproom LLC.', entity_kind: 'business', role: 'business_licensee', shared_key: null },
      { name: 'Corner Pub', entity_kind: 'unknown', role: 'business_dba', shared_key: null },
      {
        name: 'Sample Holdings LLC',
        entity_kind: 'business',
        role: 'license_owner',
        shared_key: 'shakopee-energov:00000000-0000-4000-8000-000000000601',
      },
      { name: 'Pat Example', entity_kind: 'unknown', role: 'license_applicant', shared_key: null },
    ]);
  });

  it('stores a license with no company and a contact whose name normalizes to nothing, without people_index rows', async () => {
    const db = createTestDb();
    const site = fakeSite([result(RENTAL, { CompanyName: null })]);
    site.contacts = [{ ...FIXTURE.contacts.Result[1], FirstName: '-', LastName: '' }];
    await shakopeeLicenses.run(context(db, site.fetch, NOW, null));
    expect(await rows(db, 'SELECT role, name, name_norm FROM license_contacts')).toEqual([{ role: 'owner', name: '-', name_norm: null }]);
    expect(await db.prepare('SELECT count(*) AS n FROM people_index').first('n')).toBe(0);
  });

  it('finishes a pass whose last page holds only dog licenses', async () => {
    const db = createTestDb();
    const site = fakeSite([result(DOG)]);
    expect(await shakopeeLicenses.run(context(db, site.fetch, NOW, null))).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(site.contactCalls).toEqual([]);
  });

  it('starts the pass over when it saw fewer licenses than the search lists, and fails after repeated misses', async () => {
    const db = createTestDb();
    const site = fakeSite();
    site.extraTotal = 1;
    const first = await shakopeeLicenses.run(context(db, site.fetch, NOW, null));
    expect(first).toEqual({ done: false, cursor: JSON.stringify({ startedAt: null, page: 1, skipped: 0, restarts: 1 }), rowsChanged: 2 });
    const second = await shakopeeLicenses.run(context(db, site.fetch, LATER, first.cursor));
    expect(JSON.parse(second.cursor as string)).toMatchObject({ restarts: 2 });
    await expect(shakopeeLicenses.run(context(db, site.fetch, NEXT_DAY, second.cursor))).rejects.toThrow(
      'shakopee-licenses: 3 passes in a row saw fewer licenses than the search lists (last: 2 stored and 1 skipped of 4); refusing to mark the rest removed',
    );
    expect(await db.prepare('SELECT count(*) AS n FROM business_licenses WHERE removed_at IS NOT NULL').first('n')).toBe(0);

    site.extraTotal = 0;
    expect(await shakopeeLicenses.run(context(db, site.fetch, NEXT_DAY, second.cursor))).toMatchObject({ done: true, cursor: null });
  });

  it('refuses unknown modules, missing fields, failed answers and a search past the paging limit', async () => {
    const db = createTestDb();
    const run = (site: ReturnType<typeof fakeSite>) => shakopeeLicenses.run(context(db, site.fetch, NOW, null));
    await expect(run(fakeSite([result(RENTAL, { ModuleName: 4 })]))).rejects.toThrow(
      'shakopee-licenses: RENT-900001-2026 has an unknown ModuleName 4',
    );
    await expect(run(fakeSite([result(RENTAL, { CaseId: ' ' })]))).rejects.toThrow('shakopee-licenses: a search result has no CaseId');
    const tooMany = fakeSite();
    tooMany.extraTotal = 10_000;
    await expect(run(tooMany)).rejects.toThrow('shakopee-licenses: the search lists 10003 licenses, past its 10000-row paging limit');
    const down = fakeSite();
    down.fail = new Response('busy', { status: 503 });
    await expect(run(down)).rejects.toThrow('shakopee-licenses: search page 1 answered HTTP 503');
    const refused = fakeSite();
    refused.fail = Response.json({ Success: false, ErrorMessage: 'Tenant missing' });
    await expect(run(refused)).rejects.toThrow('shakopee-licenses: search page 1 failed: Tenant missing');
    const silent = fakeSite();
    silent.fail = Response.json({ Success: false });
    await expect(run(silent)).rejects.toThrow(/^shakopee-licenses: search page 1 failed$/);
    const empty = fakeSite();
    empty.fail = Response.json({ Success: true, Result: { TotalFound: 1 } });
    await expect(run(empty)).rejects.toThrow('shakopee-licenses: search answer has no EntityResults');
    const noTotal = fakeSite();
    noTotal.fail = Response.json({ Success: true, Result: { EntityResults: [] } });
    await expect(run(noTotal)).rejects.toThrow('shakopee-licenses: search answer has no TotalFound');
  });

  it('stores a license whose contacts call answers StatusCode 204 as a license with no contacts', async () => {
    // What the contacts call answered for license AFE13ADD-6290-44F7-9670-E98424A9A8C2, which has none, on 2026-12-07.
    const db = createTestDb();
    const site = fakeSite([result(RENTAL)]);
    site.contactsAnswer = { Result: null, Success: false, ErrorMessage: '', StatusCode: 204, BrokenRules: [] };
    expect(await shakopeeLicenses.run(context(db, site.fetch, NOW, null))).toMatchObject({ done: true });
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM business_licenses')).toEqual([{ n: 1 }]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM license_contacts')).toEqual([{ n: 0 }]);
  });

  it('refuses a contacts answer that is not a list', async () => {
    const db = createTestDb();
    const site = fakeSite([result(RENTAL)]);
    site.contacts = { Items: [] } as unknown as Contact[];
    await expect(shakopeeLicenses.run(context(db, site.fetch, NOW, null))).rejects.toThrow(
      `shakopee-licenses: contacts of ${RENTAL.CaseId} is not a list`,
    );
  });
});
