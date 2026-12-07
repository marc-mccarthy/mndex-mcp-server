import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cottageGroveLicenses, SITE } from '../src/ingest/cottage-grove-licenses.js';
import { type SearchResult, toRow } from '../src/ingest/energov-licenses.js';
import type { Contact } from '../src/ingest/energov-permits.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { createTestDb } from './d1.js';

const FIXTURE: { search: { Result: { EntityResults: SearchResult[] } }; contacts: { Result: Contact[] } } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'cottage-grove-licenses.json'), 'utf8'),
);
const API = 'https://eplcss.cottagegrovemn.gov/energov_prod/selfservice/api/energov';
const NOW = '2026-12-07T15:00:00Z';
const [RENTAL, SOLICITOR] = FIXTURE.search.Result.EntityResults;

describe('cottage-grove-licenses', () => {
  it('runs weekly on the Cottage Grove EnerGov site', () => {
    expect(cottageGroveLicenses).toMatchObject({ id: 'cottage-grove-licenses', intervalHours: 168 });
    expect(SITE).toMatchObject({
      tenant: 'CottageGroveMNProd',
      countyFips: '27163',
      pinDigits: 13,
      sharedKeyPrefix: 'cottage-grove-energov',
    });
  });

  it('maps a rental with its Washington PIN and a solicitor license with no parcel', () => {
    expect(toRow(SITE, RENTAL)).toMatchObject({
      license_number: 'RENT-900011-',
      agency_id: 'city-cottage-grove',
      city_name: 'Cottage Grove',
      county_fips: '27163',
      category: 'rental',
      name: 'Doe Pat',
      status: 'pending',
      status_raw: 'Fees Due',
      expires_on: null,
      address: '200 Example Trail South',
      address_norm: expect.stringMatching(/^200 EXAMPLE .*\|COTTAGE GROVE$/),
      zip: '55016',
      county_pin: '9902721340001',
      state_pin: '27163-9902721340001',
      detail_url: 'https://eplcss.cottagegrovemn.gov/energov_prod/selfservice#/businessLicense/00000000-0000-4000-8000-000000000311',
    });
    expect(toRow(SITE, SOLICITOR)).toMatchObject({
      category: 'other',
      name_norm: 'SAMPLE PAVING',
      dba_name: 'Sample Asphalt',
      status: 'active',
      issued_on: '2026-06-22',
      county_pin: null,
      state_pin: null,
    });
  });

  it('loads the licenses with their applicant contacts', async () => {
    const db = createTestDb();
    const contactCalls: string[] = [];
    const fetch: SourceFetch = async (url, init) => {
      expect(init?.headers).toMatchObject({ tenantid: '1', tenantname: 'CottageGroveMNProd' });
      const body = JSON.parse(init?.body as string);
      if (url === `${API}/entity/contacts/search/search`) {
        contactCalls.push(body.EntityId);
        return Response.json({ Success: true, Result: FIXTURE.contacts.Result });
      }
      expect(url).toBe(`${API}/search/search`);
      return Response.json(FIXTURE.search);
    };
    const context = { db, fetch, now: NOW, cursor: null, firstLoad: true, budget: { deadline: Date.now() + 60_000, queriesLeft: 900 } };
    expect(await cottageGroveLicenses.run(context)).toEqual({ done: true, cursor: null, rowsChanged: 2 });
    expect(contactCalls).toEqual([RENTAL.CaseId, SOLICITOR.CaseId]);
    expect(
      await db
        .prepare(
          `SELECT l.license_number, c.role, c.name FROM license_contacts c JOIN business_licenses l ON l.id = c.business_license_id
           ORDER BY l.license_number`,
        )
        .raw(),
    ).toEqual([
      ['RENT-900011-', 'applicant', 'Pat Doe'],
      ['SOLIC-900012-', 'applicant', 'Pat Doe'],
    ]);
    expect(
      await db
        .prepare("SELECT shared_key FROM people_index WHERE role = 'license_applicant' AND source_id = 'cottage-grove-licenses'")
        .raw(),
    ).toEqual([
      ['cottage-grove-energov:00000000-0000-4000-8000-000000000611'],
      ['cottage-grove-energov:00000000-0000-4000-8000-000000000611'],
    ]);
  });
});
