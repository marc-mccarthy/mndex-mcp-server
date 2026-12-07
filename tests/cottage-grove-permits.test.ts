import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cottageGrovePermits, SITE } from '../src/ingest/cottage-grove-permits.js';
import { apiUrl, type Contact, type Detail, type SearchResult, toSearchRow } from '../src/ingest/energov-permits.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { createTestDb } from './d1.js';

const FIXTURE: {
  search: { Result: { EntityResults: SearchResult[] } };
  permitdetail: { Result: Detail };
  contacts: { Result: Contact[] };
} = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'cottage-grove-permits.json'), 'utf8'));
const NOW = '2026-12-06T15:00:00Z';
const SEARCH = FIXTURE.search.Result.EntityResults;
const API_URL = apiUrl(SITE);

function fakeSelfService() {
  const calls = { searches: [] as string[], details: [] as string[] };
  const fetch: SourceFetch = async (url, init = {}) => {
    expect(new Headers(init.headers).get('tenantname')).toBe('CottageGroveMNProd');
    const body = JSON.parse(init.body as string);
    if (url === `${API_URL}/search/search`) {
      const criteria = body.PermitCriteria;
      if (criteria.IssueDateFrom === undefined) return Response.json({ Success: true, Result: { EntityResults: [] } });
      const from = criteria.IssueDateFrom.slice(0, 10);
      const to = criteria.IssueDateTo.slice(0, 10);
      calls.searches.push(from);
      const issued = (row: SearchResult) => (row.IssueDate as string).slice(0, 10);
      const matches = SEARCH.filter((row) => issued(row) >= from && issued(row) <= to);
      return Response.json({ Success: true, Result: { EntityResults: matches } });
    }
    if (url === `${API_URL}/permits/permitdetail`) {
      calls.details.push(body.EntityId);
      return Response.json(FIXTURE.permitdetail);
    }
    expect(url).toBe(`${API_URL}/entity/contacts/search/search`);
    return Response.json(FIXTURE.contacts);
  };
  return Object.assign(calls, { fetch });
}

describe('cottage-grove-permits', () => {
  it('runs daily', () => {
    expect(cottageGrovePermits).toMatchObject({ id: 'cottage-grove-permits', intervalHours: 24 });
  });

  it('maps an EnerGov permit with its Washington County PIN and a legacy permit by its full address', () => {
    expect(toSearchRow(SITE, SEARCH[0])).toMatchObject({
      permit_number: '2022-000201',
      agency_id: 'city-cottage-grove',
      city_name: 'Cottage Grove',
      county_fips: '27163',
      status: 'finaled',
      issued_on: '2023-04-03',
      county_pin: '0000000000001',
      state_pin: '27163-0000000000001',
      detail_url: 'https://eplcss.cottagegrovemn.gov/energov_prod/selfservice#/permit/00000000-0000-4000-8000-000000000201',
    });
    expect(toSearchRow(SITE, SEARCH[1])).toMatchObject({
      permit_number: 'CG-2019-00202',
      permit_type: 'Legacy - Permit',
      status: 'other',
      status_raw: 'Fees Paid',
      address: '200 SAMPLE AVE S',
      address_norm: '200 SAMPLE AVE S|COTTAGE GROVE',
      county_pin: null,
      state_pin: null,
    });
  });

  it('loads the permit history since 1994 with each permit detail and contacts', async () => {
    const db = createTestDb();
    const portal = fakeSelfService();
    const budget = { deadline: Date.now() + 60_000, queriesLeft: 900 };
    const result = await cottageGrovePermits.run({ db, fetch: portal.fetch, now: NOW, cursor: null, firstLoad: true, budget });
    expect(result).toEqual({ done: true, cursor: JSON.stringify({ lastFullAt: NOW }), rowsChanged: 2 });
    expect(portal.searches[0]).toBe('1994-01-01');
    expect(portal.details).toEqual(['00000000-0000-4000-8000-000000000202', '00000000-0000-4000-8000-000000000201']);
    const permits = await db.prepare('SELECT permit_number, state_pin, contractor_name FROM permits ORDER BY permit_number').all();
    expect(permits.results).toEqual([
      { permit_number: '2022-000201', state_pin: '27163-0000000000001', contractor_name: 'EXAMPLE HOMEBUILDERS INC' },
      { permit_number: 'CG-2019-00202', state_pin: null, contractor_name: 'EXAMPLE HOMEBUILDERS INC' },
    ]);
    const people = await db.prepare("SELECT DISTINCT shared_key FROM people_index WHERE role = 'permit_contractor'").all();
    expect(people.results).toEqual([{ shared_key: 'cottage-grove-energov:00000000-0000-4000-8000-0000000002e1' }]);
  });
});
