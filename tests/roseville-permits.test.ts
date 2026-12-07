import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addressNorm, gridRows, ingestAccelaPermits, nextPage, parseDetail, searchUrl } from '../src/ingest/accela-permits.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { normalizeName } from '../src/ingest/normalize.js';
import { rosevillePermits, SITE } from '../src/ingest/roseville-permits.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

const FIXTURE: {
  search_page: string;
  results: string[];
  no_results: string;
  details: Record<string, string>;
} = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'roseville-permits.json'), 'utf8'));
const SAMPLES = join(import.meta.dirname, '..', 'samples', 'roseville-permits');
const SEARCH_URL = searchUrl(SITE);
const START = 'ctl00$PlaceHolderMain$generalSearchForm$txtGSStartDate';
const END = 'ctl00$PlaceHolderMain$generalSearchForm$txtGSEndDate';
const NOW = '2099-01-05T15:00:00Z';
// A site whose history starts a week before the fixture, so a first load is two windows.
const NEAR_SITE = { ...SITE, firstOpenedDate: '2098-12-25' };
const detailUrl = (capId: string) =>
  `https://aca-prod.accela.com/ROSEVILLE_MN/Cap/CapDetail.aspx?Module=Building&TabName=Building&capID1=REC99&capID2=00000&capID3=${capId}&agencyCode=ROSEVILLE_MN&IsToShowInspection=`;
const iso = (us: string | null) => `${us?.slice(6)}-${us?.slice(0, 2)}-${us?.slice(3, 5)}`;

// Serves the search form, the two result pages for a window that covers 2099-01-01 to 2099-01-04, the no-results
// page for any other window, and the detail pages by capID3.
function fakeAccela() {
  const state = { windows: [] as string[], detailCalls: [] as string[] };
  const fetch: SourceFetch = async (url, init = {}) => {
    if (url === SEARCH_URL && (init.method ?? 'GET') === 'GET') return new Response(FIXTURE.search_page);
    if (url === SEARCH_URL) {
      const form = new URLSearchParams(init.body as string);
      if (form.get('__EVENTTARGET') === 'ctl00$PlaceHolderMain$btnNewSearch') {
        const [from, to] = [iso(form.get(START)), iso(form.get(END))];
        state.windows.push(`${from}/${to}`);
        return new Response(from <= '2099-01-04' && to >= '2099-01-01' ? FIXTURE.results[0] : FIXTURE.no_results);
      }
      return new Response(FIXTURE.results[1]);
    }
    const capId = new URL(url).searchParams.get('capID3') ?? '';
    state.detailCalls.push(capId);
    return new Response(FIXTURE.details[capId]);
  };
  return Object.assign(state, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, cursor: string | null = null): IngestContext {
  return { db, fetch, now: NOW, cursor, firstLoad: cursor === null, budget: { deadline: Date.now() + 60_000, queriesLeft: 900 } };
}

async function firstLoad() {
  const db = createTestDb();
  const site = fakeAccela();
  const result = await ingestAccelaPermits(NEAR_SITE, context(db, site.fetch));
  return { db, site, result };
}

async function permit(db: D1Database, number: string) {
  return db.prepare('SELECT * FROM permits WHERE source_record_id = ?').bind(number).first<Record<string, unknown>>();
}

describe('roseville-permits', () => {
  it('runs daily and starts at the oldest records', async () => {
    expect(rosevillePermits).toMatchObject({ id: 'roseville-permits', intervalHours: 24 });
    const site = fakeAccela();
    const stop: SourceFetch = async (url, init) => {
      if (site.windows.length > 0) throw new Error('stop');
      return site.fetch(url, init);
    };
    await expect(rosevillePermits.run(context(createTestDb(), stop))).rejects.toThrow('stop');
    expect(site.windows).toEqual(['1995-01-01/1995-01-07']);
  });

  it('first loads the grid with its expiration dates and street-only addresses, and reads each record detail', async () => {
    const { db, site, result } = await firstLoad();
    expect(result).toEqual({ done: true, cursor: JSON.stringify({ lastRefreshAt: NOW }), rowsChanged: 3 });
    expect(site.windows).toEqual(['2098-12-25/2098-12-31', '2099-01-01/2099-01-05']);
    expect(site.detailCalls).toEqual(['00001', '00002', '00003']);
    expect(await permit(db, 'B99-0001')).toEqual({
      id: expect.any(Number),
      source_id: 'roseville-permits',
      source_record_id: 'B99-0001',
      fetched_at: NOW,
      source_as_of: NOW,
      content_hash: expect.any(String),
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
      permit_number: 'B99-0001',
      agency_id: 'city-roseville',
      city_name: 'Roseville',
      county_fips: '27123',
      permit_type: 'Residential Siding',
      sub_type: null,
      work_type: null,
      description: 'repair/replace siding | 17SQ | 31K estimate',
      status: 'applied',
      status_raw: 'Submitted',
      applied_on: '2099-01-04',
      issued_on: null,
      finaled_on: null,
      expires_on: '2099-01-04',
      cancelled_on: null,
      address: '100 Example St W',
      address_norm: '100 EXAMPLE ST W|ROSEVILLE',
      county_pin: '000000000001',
      state_pin: '27123-000000000001',
      valuation_cents: 3100000,
      valuation_kind: 'estimated',
      fees_cents: null,
      contractor_name: 'EXAMPLE ROOFING AND CONTRACTING LLC',
      contractor_name_norm: normalizeName('EXAMPLE ROOFING AND CONTRACTING LLC'),
      contractor_license_number: 'BC999991',
      detail_url: detailUrl('00001'),
    });
    expect(await permit(db, 'E99-0002')).toMatchObject({
      status: 'issued',
      expires_on: '2099-07-02',
      address: '200 Sample Ave N Unit 7',
      address_norm: '200 SAMPLE AVE N|ROSEVILLE',
      county_pin: null,
      state_pin: null,
      valuation_cents: null,
      contractor_license_number: 'EA999992',
    });
    expect(await permit(db, 'M99-0003')).toMatchObject({
      status: 'finaled',
      status_raw: 'Closed',
      expires_on: null,
      address_norm: '300 COUNTY RD B2 W|ROSEVILLE',
      state_pin: '27123-000000000003',
      valuation_cents: null,
      contractor_name: null,
    });
    expect(await permit(db, '99TMP-000001')).toBeNull();
  });

  it('stores the applicant, licensed professional and owner, with no phone or email', async () => {
    const { db } = await firstLoad();
    const contacts = await db
      .prepare(
        `SELECT p.permit_number, c.role, c.role_raw, c.name, c.license_number, c.address FROM permit_contacts c
         JOIN permits p ON p.id = c.permit_id ORDER BY p.permit_number, c.role`,
      )
      .all();
    expect(contacts.results).toEqual([
      {
        permit_number: 'B99-0001',
        role: 'applicant',
        role_raw: 'Applicant',
        name: 'Example Roofing and Contracting LLC',
        license_number: null,
        address: null,
      },
      {
        permit_number: 'B99-0001',
        role: 'contractor',
        role_raw: 'Contractor',
        name: 'EXAMPLE ROOFING AND CONTRACTING LLC',
        license_number: 'BC999991',
        address: '1 Example Way N, Ste 201, Example City, MN, 55000',
      },
      {
        permit_number: 'B99-0001',
        role: 'owner',
        role_raw: 'Owner',
        name: 'SAMPLE HOLDINGS INC',
        license_number: null,
        address: 'EXAMPLE HEIGHTS MN 55000 750',
      },
      {
        permit_number: 'E99-0002',
        role: 'applicant',
        role_raw: 'Applicant',
        name: 'Sample Electric, LLC',
        license_number: null,
        address: null,
      },
      {
        permit_number: 'E99-0002',
        role: 'contractor',
        role_raw: 'Electrical',
        name: 'SAMPLE ELECTRIC LLC',
        license_number: 'EA999992',
        address: 'PO Box 1, Example Town, MN, 56000',
      },
      {
        permit_number: 'E99-0002',
        role: 'owner',
        role_raw: 'Owner',
        name: 'JOHN EXAMPLE',
        license_number: null,
        address: 'ROSEVILLE MN 55100 344',
      },
      { permit_number: 'M99-0003', role: 'applicant', role_raw: 'Applicant', name: 'Pat Q Example', license_number: null, address: null },
      {
        permit_number: 'M99-0003',
        role: 'owner',
        role_raw: 'Owner',
        name: 'EXAMPLE FAMILY TRUST',
        license_number: null,
        address: 'ROSEVILLE MN 55100',
      },
    ]);
    const stored = JSON.stringify(contacts.results);
    expect(stored).not.toContain('@');
    expect(stored).not.toContain('555-');
    const people = await db
      .prepare("SELECT name, entity_kind, shared_key FROM people_index WHERE role = 'permit_applicant' ORDER BY name")
      .all();
    expect(people.results).toEqual([
      { name: 'Example Roofing and Contracting LLC', entity_kind: 'business', shared_key: null },
      { name: 'Pat Q Example', entity_kind: 'unknown', shared_key: null },
      { name: 'Sample Electric, LLC', entity_kind: 'business', shared_key: null },
    ]);
  });

  it('fails on an unreadable expiration date and reads an applicant with no name as none', () => {
    expect(() => gridRows(SITE, FIXTURE.results[0].replace('lblExpirationDate">01/04/2099<', 'lblExpirationDate">soon<'))).toThrow(
      'roseville-permits: B99-0001 has an unreadable expiration date "soon"',
    );
    const nameless = FIXTURE.details['00003'].replace(/<span class='contactinfo_[a-z]+name'>[^<]*<\/span>/g, '');
    expect(parseDetail(SITE, nameless, 'test').applicant).toBeNull();
  });

  it('normalizes a street-only address in the site city without its unit', () => {
    expect(addressNorm('534 Lovell Ave W Unit 7', 'Roseville')).toBe('534 LOVELL AVE W|ROSEVILLE');
    expect(addressNorm('1940 Fulham St N #211', 'Roseville')).toBe('1940 FULHAM ST N|ROSEVILLE');
    expect(addressNorm('100 Oak Stevens', 'Roseville')).toBe('100 OAK STEVENS|ROSEVILLE');
    expect(addressNorm('Lovell Ave W', 'Roseville')).toBeNull();
  });

  it('reads the real result grid and detail pages', () => {
    const grid = readFileSync(join(SAMPLES, 'search-results-grid.html'), 'utf8');
    const rows = gridRows(SITE, grid);
    expect(rows).toHaveLength(9);
    expect(rows[0]).toEqual({
      permit_number: 'M26-0816',
      agency_id: 'city-roseville',
      city_name: 'Roseville',
      county_fips: '27123',
      permit_type: 'Residential Mechanical',
      work_type: null,
      description: 'Replace furnace, air conditioner, water heater',
      status: 'applied',
      status_raw: 'Submitted',
      applied_on: '2026-12-06',
      expires_on: '2026-12-06',
      address: '534 Lovell Ave W Unit 7',
      address_norm: '534 LOVELL AVE W|ROSEVILLE',
      detail_url:
        'https://aca-prod.accela.com/ROSEVILLE_MN/Cap/CapDetail.aspx?Module=Building&TabName=Building&capID1=REC26&capID2=00000&capID3=006BV&agencyCode=ROSEVILLE_MN&IsToShowInspection=',
    });
    expect(nextPage(grid)).toBe('ctl00$PlaceHolderMain$dgvPermitList$gdvPermitList$ctl13$ctl14');

    expect(parseDetail(SITE, readFileSync(join(SAMPLES, 'capdetail-B26-3157.html'), 'utf8'), 'sample')).toEqual({
      applicant: { name: 'Bold North Roofing and Contracting LLC', address: null },
      professional: {
        name: 'BOLD NORTH ROOFING AND CONTRACTING LLC',
        address: '13700 83rd Way N, Ste 201, Maple Grove, MN, 55369',
        licenseType: 'Contractor',
        licenseNumber: 'BC781275',
      },
      owner: { name: 'J W MOORE INC', address: 'VADNAIS HEIGHTS MN 55127 750' },
      jobValue: 31543,
      parcel: '052923220061',
    });
    expect(parseDetail(SITE, readFileSync(join(SAMPLES, 'capdetail-E26-1231.html'), 'utf8'), 'sample')).toEqual({
      applicant: { name: 'Spartan Electric, LLC', address: null },
      professional: {
        name: 'SPARTAN ELECTRIC LLC',
        address: 'PO Box 395, Rockville, MN, 56369',
        licenseType: 'Electrical',
        licenseNumber: 'EA757365',
      },
      owner: { name: 'MATTHEW J MCCUE', address: 'ROSEVILLE MN 55113 344' },
      jobValue: null,
      parcel: null,
    });
  });
});
