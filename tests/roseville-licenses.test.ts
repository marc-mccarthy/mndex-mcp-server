import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ingestAccelaLicenses, licenseRows, names } from '../src/ingest/accela-licenses.js';
import { searchUrl } from '../src/ingest/accela-permits.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { rosevilleLicenses, SITE } from '../src/ingest/roseville-licenses.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

const FIXTURE: { search_page: string; results: string[]; no_results: string } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'roseville-licenses.json'), 'utf8'),
);
const SAMPLE = join(import.meta.dirname, '..', 'samples', 'roseville-licenses', 'results-page1.html');
const SEARCH_URL = searchUrl(SITE);
const START = 'ctl00$PlaceHolderMain$generalSearchForm$txtGSStartDate';
const NOW = '2099-01-05T15:00:00Z';
// A site whose history starts in the fixture's week, so a first load is one window.
const NEAR_SITE = { ...SITE, firstOpenedDate: '2099-01-01' };

// Serves the search form, the fixture's one result page for the window starting 2099-01-01, and no results otherwise.
const fetchAccela: SourceFetch = async (url, init = {}) => {
  expect(url).toBe(SEARCH_URL);
  if ((init.method ?? 'GET') === 'GET') return new Response(FIXTURE.search_page);
  const form = new URLSearchParams(init.body as string);
  return new Response(form.get(START) === '01/01/2099' ? FIXTURE.results[0] : FIXTURE.no_results);
};

function context(db: D1Database): IngestContext {
  return {
    db,
    fetch: fetchAccela,
    now: NOW,
    cursor: null,
    firstLoad: true,
    budget: { deadline: Date.now() + 60_000, queriesLeft: 900 },
  };
}

describe('roseville-licenses', () => {
  it('runs daily on the Licenses module', () => {
    expect(rosevilleLicenses).toMatchObject({ id: 'roseville-licenses', intervalHours: 24 });
    expect(SEARCH_URL).toBe('https://aca-prod.accela.com/ROSEVILLE_MN/Cap/CapHome.aspx?module=Licenses&TabName=Licenses');
  });

  it('stores a contractor license under the contractor name and a rental license by address', async () => {
    const db = createTestDb();
    const result = await ingestAccelaLicenses(NEAR_SITE, context(db));
    expect(result).toEqual({ done: true, cursor: JSON.stringify({ lastRefreshAt: NOW }), rowsChanged: 2 });
    const { results } = await db
      .prepare(
        `SELECT source_record_id, category, license_type, name, name_norm, dba_name, status, applied_on, expires_on, agency_id,
           city_name, address_norm FROM business_licenses ORDER BY source_record_id`,
      )
      .all();
    expect(results).toEqual([
      {
        source_record_id: 'CONT-99-00001',
        category: 'trade_card',
        license_type: 'City Contractor License',
        name: 'Example Roofing LLC',
        name_norm: 'EXAMPLE ROOFING',
        dba_name: null,
        status: 'active',
        applied_on: null,
        expires_on: '2099-12-31',
        agency_id: 'city-roseville',
        city_name: 'Roseville',
        address_norm: '100 EXAMPLE DR N|ROSEVILLE',
      },
      {
        source_record_id: 'RENT-99-00002',
        category: 'rental',
        license_type: 'Rental License',
        name: null,
        name_norm: null,
        dba_name: null,
        status: 'active',
        applied_on: null,
        expires_on: null,
        agency_id: 'city-roseville',
        city_name: 'Roseville',
        address_norm: '200 SAMPLE AVE E|ROSEVILLE',
      },
    ]);
    const { results: people } = await db.prepare('SELECT name, entity_kind, role FROM people_index').all();
    expect(people).toEqual([{ name: 'Example Roofing LLC', entity_kind: 'business', role: 'business_licensee' }]);
  });

  it('still splits a dba out of the contractor name', () => {
    expect(names('City Contractor License', 'Example Inc dba Sample Roofing', 'name')).toEqual({
      name: 'Example Inc',
      dba: 'Sample Roofing',
    });
  });

  it('still refuses a date it cannot read', () => {
    const page = FIXTURE.results[0].replace(
      '<span id="ctl00_PlaceHolderMain_dgvPermitList_gdvPermitList_ctl02_lblType">',
      '<span id="x_lblUpdatedTime">Jan 4</span><span id="ctl00_PlaceHolderMain_dgvPermitList_gdvPermitList_ctl02_lblType">',
    );
    expect(() => licenseRows(SITE, page)).toThrow('roseville-licenses: CONT-99-00001 has an unreadable date "Jan 4"');
  });

  it('reads the real result grid', () => {
    const rows = licenseRows(SITE, readFileSync(SAMPLE, 'utf8'));
    // 20 grid rows, less two temporary online applications (TMP-009830, TMP-009890) that have no detail link.
    expect(rows).toHaveLength(18);
    expect(rows.some((row) => row.license_number?.startsWith('TMP-'))).toBe(false);
    expect(rows[0]).toMatchObject({
      license_number: 'CONA26-0199',
      category: 'trade_card',
      license_type: 'City Contractor License Application',
      name: 'Air Craft Mechanical LLP',
      dba_name: null,
      status: 'active',
      applied_on: null,
      address: null,
    });
    expect(rows[1]).toMatchObject({
      license_number: 'RREG26-A-0110',
      category: 'rental',
      name: null,
      status: 'pending',
      address_norm: '769 LOVELL AVE W|ROSEVILLE',
    });
  });
});
