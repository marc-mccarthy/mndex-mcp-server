import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { apiUrl, type Contact, type Detail, type SearchResult, toContact, toSearchRow } from '../src/ingest/energov-permits.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { SITE, shakopeePermits } from '../src/ingest/shakopee-permits.js';
import { createTestDb } from './d1.js';

const FIXTURE: {
  search: { Result: { EntityResults: SearchResult[] } };
  permitdetail: { Result: Detail };
  contacts: { Result: Contact[] };
} = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'shakopee-permits.json'), 'utf8'));
const NOW = '2026-12-06T15:00:00Z';
const SEARCH = FIXTURE.search.Result.EntityResults;
const CASE_1 = '00000000-0000-4000-8000-000000000101';
const API_URL = apiUrl(SITE);
// What the contacts call answered for permit 31718E12-AF2E-4698-9C22-833E3DB576E7, which has none, on 2026-12-07.
const NO_CONTACTS = {
  Result: null,
  Success: false,
  ErrorMessage: '',
  ValidationErrorMessage: '',
  ConcurrencyErrorMessage: '',
  StatusCode: 204,
  BrokenRules: [],
};

function fakeEportal(contacts: unknown = FIXTURE.contacts) {
  const calls = { searches: [] as string[], details: [] as string[] };
  const fetch: SourceFetch = async (url, init = {}) => {
    expect(new Headers(init.headers).get('tenantname')).toBe('ShakopeeMNProd');
    const body = JSON.parse(init.body as string);
    if (url === `${API_URL}/search/search`) {
      const criteria = body.PermitCriteria;
      if (criteria.IssueDateFrom === undefined) return Response.json({ Success: true, Result: { EntityResults: [] } });
      const from = criteria.IssueDateFrom.slice(0, 10);
      const to = criteria.IssueDateTo.slice(0, 10);
      calls.searches.push(from);
      const matches = SEARCH.filter(
        (row) => (row.IssueDate as string).slice(0, 10) >= from && (row.IssueDate as string).slice(0, 10) <= to,
      );
      return Response.json({ Success: true, Result: { EntityResults: matches } });
    }
    if (url === `${API_URL}/permits/permitdetail`) {
      calls.details.push(body.EntityId);
      return Response.json(FIXTURE.permitdetail);
    }
    expect(url).toBe(`${API_URL}/entity/contacts/search/search`);
    return Response.json(contacts);
  };
  return Object.assign(calls, { fetch });
}

describe('shakopee-permits', () => {
  it('runs daily', () => {
    expect(shakopeePermits).toMatchObject({ id: 'shakopee-permits', intervalHours: 24 });
  });

  it('maps a search row with its Scott County PIN and drops placeholder contractor names', () => {
    expect(toSearchRow(SITE, SEARCH[0])).toMatchObject({
      permit_number: 'ELEC-000101-2026',
      agency_id: 'city-shakopee',
      city_name: 'Shakopee',
      county_fips: '27139',
      status: 'issued',
      issued_on: '2026-12-05',
      address: '100 Example Street',
      address_norm: '100 EXAMPLE ST|SHAKOPEE',
      county_pin: '270000001',
      state_pin: '27139-270000001',
      detail_url: `https://shakopeemn-energovpub.tylerhost.net/apps/selfservice#/permit/${CASE_1}`,
    });
    expect(toSearchRow(SITE, { ...SEARCH[0], MainParcel: '000000000001' }).state_pin).toBeNull();
    const placeholder = { ...FIXTURE.contacts.Result[1], GlobalEntityName: '' };
    expect(toContact(placeholder)).toBeNull();
    expect(toContact({ ...placeholder, FirstName: 'Jane' })).toMatchObject({ name: 'Jane CONTRACTOR', isCompany: false });
  });

  // Saint Paul, 2026-12-10: 12 "Legacy Contact" rows were named "*******", the site's mask.
  it('drops a masked name and keeps the other one', () => {
    const contact = { ...FIXTURE.contacts.Result[0], ContactTypeName: 'Legacy Contact', FirstName: null, LastName: null };
    expect(toContact({ ...contact, GlobalEntityName: '*******' })).toBeNull();
    expect(toContact({ ...contact, GlobalEntityName: null, FirstName: '*******' })).toBeNull();
    expect(toContact({ ...contact, GlobalEntityName: '*******', FirstName: 'Pat', LastName: 'Example' })).toMatchObject({
      name: 'Pat Example',
      isCompany: false,
    });
    expect(toContact({ ...contact, GlobalEntityName: 'A-1 Example', FirstName: '***' })).toMatchObject({
      name: 'A-1 Example',
      isCompany: true,
    });
  });

  it('loads every permit issued since 1985 up to today, skipping future issue dates', async () => {
    const db = createTestDb();
    const eportal = fakeEportal();
    const context = {
      db,
      fetch: eportal.fetch,
      now: NOW,
      cursor: null,
      firstLoad: true,
      budget: { deadline: Date.now() + 60_000, queriesLeft: 900 },
    };
    const result = await shakopeePermits.run(context);
    expect(result).toEqual({ done: true, cursor: JSON.stringify({ lastFullAt: NOW }), rowsChanged: 1 });
    expect(eportal.searches[0]).toBe('1985-01-01');
    expect(eportal.details).toEqual([CASE_1]);
    const permits = await db.prepare('SELECT source_id, permit_number, state_pin, valuation_cents, contractor_name FROM permits').all();
    expect(permits.results).toEqual([
      {
        source_id: 'shakopee-permits',
        permit_number: 'ELEC-000101-2026',
        state_pin: '27139-270000001',
        valuation_cents: 4000000,
        contractor_name: 'EXAMPLE ELECTRIC LLC',
      },
    ]);
    const people = await db.prepare('SELECT name, role, shared_key FROM people_index ORDER BY id').all();
    expect(people.results).toEqual([
      { name: 'Example Electric LLC', role: 'permit_applicant', shared_key: 'shakopee-energov:00000000-0000-4000-8000-0000000001e1' },
      { name: 'EXAMPLE ELECTRIC LLC', role: 'permit_contractor', shared_key: 'shakopee-energov:00000000-0000-4000-8000-0000000001e2' },
      { name: 'SAMPLE HOLDINGS INC', role: 'permit_owner', shared_key: 'shakopee-energov:00000000-0000-4000-8000-0000000001e3' },
    ]);
  });

  it('stores a permit whose contacts call answers StatusCode 204 as a permit with no contacts', async () => {
    const db = createTestDb();
    const context = {
      db,
      fetch: fakeEportal(NO_CONTACTS).fetch,
      now: NOW,
      cursor: null,
      firstLoad: true,
      budget: { deadline: Date.now() + 60_000, queriesLeft: 900 },
    };
    expect(await shakopeePermits.run(context)).toMatchObject({ done: true, rowsChanged: 1 });
    expect((await db.prepare('SELECT permit_number, contractor_name FROM permits').all()).results).toEqual([
      { permit_number: 'ELEC-000101-2026', contractor_name: null },
    ]);
    expect((await db.prepare('SELECT COUNT(*) AS n FROM permit_contacts').all()).results).toEqual([{ n: 0 }]);
  });
});
