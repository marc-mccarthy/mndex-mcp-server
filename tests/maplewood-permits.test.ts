import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  addressNorm,
  formFields,
  gridRows,
  ingestAccelaPermits,
  MAX_DETAILS_PER_RUN,
  nextPage,
  parseDetail,
  searchUrl,
} from '../src/ingest/accela-permits.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { maplewoodPermits, SITE } from '../src/ingest/maplewood-permits.js';
import { normalizeName } from '../src/ingest/normalize.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

const FIXTURE: {
  search_page: string;
  results: string[];
  no_results: string;
  error_page: string;
  details: Record<string, string>;
} = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'maplewood-permits.json'), 'utf8'));
const SAMPLES = join(import.meta.dirname, '..', 'samples', 'maplewood-permits');
const SEARCH_URL = searchUrl(SITE);
const START = 'ctl00$PlaceHolderMain$generalSearchForm$txtGSStartDate';
const END = 'ctl00$PlaceHolderMain$generalSearchForm$txtGSEndDate';
const NEXT = 'ctl00$PlaceHolderMain$dgvPermitList$gdvPermitList$ctl13$ctl14';
const NOW = '2099-01-05T15:00:00Z';
const NEXT_DAY = '2099-01-06T15:00:00Z';
// A site whose history starts a week before the fixture, so a first load is two windows.
const NEAR_SITE = { ...SITE, firstOpenedDate: '2098-12-25' };
const detailUrl = (capId: string) =>
  `https://aca-prod.accela.com/MAPLEWOOD/Cap/CapDetail.aspx?Module=Building&TabName=Building&capID1=REC99&capID2=00000&capID3=${capId}&agencyCode=MAPLEWOOD&IsToShowInspection=`;
const iso = (us: string | null) => `${us?.slice(6)}-${us?.slice(0, 2)}-${us?.slice(3, 5)}`;

// Serves the search form, the result pages (each page's viewstate names it) for a window that covers 2099-01-01 to
// 2099-01-04, the no-results page for any other window, and the detail pages by capID3.
function fakeAccela(pages: string[] = FIXTURE.results) {
  const state = {
    pages,
    searchPage: FIXTURE.search_page,
    searchStatus: 200,
    details: { ...FIXTURE.details } as Record<string, string>,
    anyDetail: null as string | null,
    windows: [] as string[],
    detailCalls: [] as string[],
  };
  const fetch: SourceFetch = async (url, init = {}) => {
    if (url === SEARCH_URL && (init.method ?? 'GET') === 'GET') return new Response(state.searchPage, { status: state.searchStatus });
    if (url === SEARCH_URL) {
      const headers = new Headers(init.headers);
      if (headers.get('referer') !== SEARCH_URL || headers.get('origin') !== 'https://aca-prod.accela.com')
        return new Response(FIXTURE.error_page);
      const form = new URLSearchParams(init.body as string);
      const target = form.get('__EVENTTARGET');
      if (target === 'ctl00$PlaceHolderMain$btnNewSearch') {
        expect(form.get('__VIEWSTATE')).toBe('SYNTHETIC/VIEWSTATE+HOME=');
        const [from, to] = [iso(form.get(START)), iso(form.get(END))];
        state.windows.push(`${from}/${to}`);
        return new Response(from <= '2099-01-04' && to >= '2099-01-01' ? state.pages[0] : FIXTURE.no_results);
      }
      expect(target).toBe(NEXT);
      const page = Number(/PAGE(\d+)=/.exec(form.get('__VIEWSTATE') ?? '')?.[1]);
      return new Response(state.pages[page]);
    }
    const capId = new URL(url).searchParams.get('capID3') ?? '';
    state.detailCalls.push(capId);
    const html = state.details[capId] ?? state.anyDetail;
    return html === null ? new Response('missing', { status: 404 }) : new Response(html);
  };
  return Object.assign(state, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, now: string, cursor: string | null = null, queries = 900): IngestContext {
  return { db, fetch, now, cursor, firstLoad: cursor === null, budget: { deadline: Date.now() + 60_000, queriesLeft: queries } };
}

async function permit(db: D1Database, number: string) {
  return db.prepare('SELECT * FROM permits WHERE source_record_id = ?').bind(number).first<Record<string, unknown>>();
}

async function firstLoad() {
  const db = createTestDb();
  const site = fakeAccela();
  const result = await ingestAccelaPermits(NEAR_SITE, context(db, site.fetch, NOW));
  return { db, site, result };
}

describe('maplewood-permits', () => {
  it('runs daily', () => {
    expect(maplewoodPermits).toMatchObject({ id: 'maplewood-permits', intervalHours: 24 });
  });

  it('first loads every week since the first opened date, paging the grid and reading each record detail', async () => {
    const { db, site, result } = await firstLoad();
    expect(result).toEqual({ done: true, cursor: JSON.stringify({ lastRefreshAt: NOW }), rowsChanged: 3 });
    expect(site.windows).toEqual(['2098-12-25/2098-12-31', '2099-01-01/2099-01-05']);
    expect(site.detailCalls).toEqual(['00001', '00002', '00003']);
    expect(await permit(db, 'BLD-99-00002RM')).toEqual({
      id: expect.any(Number),
      source_id: 'maplewood-permits',
      source_record_id: 'BLD-99-00002RM',
      fetched_at: NOW,
      source_as_of: NOW,
      content_hash: expect.any(String),
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
      permit_number: 'BLD-99-00002RM',
      agency_id: 'city-maplewood',
      city_name: 'Maplewood',
      county_fips: '27123',
      permit_type: 'Residential Mechanical',
      sub_type: null,
      work_type: 'Mechanical',
      description: 'Replace furnace',
      status: 'issued',
      status_raw: 'Issued',
      applied_on: '2099-01-03',
      issued_on: null,
      finaled_on: null,
      expires_on: null,
      cancelled_on: null,
      address: '200 East Sample Avenue, Unit 4, Maplewood MN 55100',
      address_norm: '200 SAMPLE AVE E|MAPLEWOOD',
      county_pin: '000000000002',
      state_pin: '27123-000000000002',
      valuation_cents: 600050,
      valuation_kind: 'estimated',
      fees_cents: null,
      contractor_name: 'SAMPLE HEATING & AIR INC',
      contractor_name_norm: normalizeName('SAMPLE HEATING & AIR INC'),
      contractor_license_number: 'CR999991',
      detail_url: detailUrl('00002'),
    });
    expect(await permit(db, 'BLD-99-00001CB')).toMatchObject({
      description: 'Example water restoration - insulation & drywall - **Emailed for city license 1/4 -XX**',
      status: 'applied',
      status_raw: 'Plan Review',
      address_norm: '100 EXAMPLE DR N|MAPLEWOOD',
      state_pin: '27123-000000000001',
      valuation_cents: 2500000,
      contractor_name: null,
      contractor_license_number: null,
    });
    expect(await permit(db, 'BLD-99-00003RE')).toMatchObject({
      status: 'finaled',
      county_pin: '0000-000-03',
      state_pin: null,
      valuation_cents: null,
      valuation_kind: null,
      contractor_name: 'EXAMPLE ELECTRIC LLC',
      contractor_license_number: 'EA999992',
    });
    expect(await permit(db, '99TMP-000001')).toBeNull();
  });

  it('stores the licensed professional and owner as contacts and in people_index, keyed by license number', async () => {
    const { db } = await firstLoad();
    const contacts = await db
      .prepare(
        `SELECT p.permit_number, c.role, c.role_raw, c.name, c.license_number, c.address FROM permit_contacts c
         JOIN permits p ON p.id = c.permit_id ORDER BY p.permit_number, c.role`,
      )
      .all();
    expect(contacts.results).toEqual([
      {
        permit_number: 'BLD-99-00001CB',
        role: 'owner',
        role_raw: 'Owner',
        name: 'EXAMPLE COMMONS LLC',
        license_number: null,
        address: '100 EXAMPLE DR N, SAINT PAUL MN 55100',
      },
      {
        permit_number: 'BLD-99-00002RM',
        role: 'contractor',
        role_raw: 'Mechanical Contractor',
        name: 'SAMPLE HEATING & AIR INC',
        license_number: 'CR999991',
        address: '500 SAMPLE AVE N, Example City, MN, 55400',
      },
      {
        permit_number: 'BLD-99-00002RM',
        role: 'owner',
        role_raw: 'Owner',
        name: 'JANE Q SAMPLE',
        license_number: null,
        address: '200 SAMPLE AVE E, MAPLEWOOD MN 55100',
      },
      {
        permit_number: 'BLD-99-00003RE',
        role: 'contractor',
        role_raw: 'Class A Electrical Contractor',
        name: 'EXAMPLE ELECTRIC LLC',
        license_number: 'EA999992',
        address: null,
      },
    ]);
    const people = await db.prepare('SELECT name, entity_kind, role, shared_key, source_as_of FROM people_index ORDER BY name').all();
    expect(people.results).toEqual([
      { name: 'EXAMPLE COMMONS LLC', entity_kind: 'business', role: 'permit_owner', shared_key: null, source_as_of: NOW },
      { name: 'EXAMPLE ELECTRIC LLC', entity_kind: 'business', role: 'permit_contractor', shared_key: 'EA999992', source_as_of: NOW },
      { name: 'JANE Q SAMPLE', entity_kind: 'unknown', role: 'permit_owner', shared_key: null, source_as_of: NOW },
      { name: 'SAMPLE HEATING & AIR INC', entity_kind: 'business', role: 'permit_contractor', shared_key: 'CR999991', source_as_of: NOW },
    ]);
  });

  it('searches the last 30 days daily and refetches only records whose grid row changed', async () => {
    const { db, site, result } = await firstLoad();
    site.windows.length = 0;
    site.detailCalls.length = 0;
    // With Maplewood's own first date, so the 30 days are not cut at the test site's first date.
    const rerun = await ingestAccelaPermits(SITE, context(db, site.fetch, NEXT_DAY, result.cursor));
    expect(rerun).toEqual({ done: true, cursor: JSON.stringify({ lastRefreshAt: NOW }), rowsChanged: 0 });
    expect(site.windows[0]).toBe('2098-12-07/2098-12-13');
    expect(site.windows.at(-1)).toBe('2099-01-04/2099-01-06');
    expect(site.detailCalls).toEqual([]);
    expect(await permit(db, 'BLD-99-00002RM')).toMatchObject({ fetched_at: NOW, changed_at: NOW });

    site.pages = [site.pages[0].replace('lblStatus">Issued<', 'lblStatus">Finaled<'), site.pages[1]];
    site.details['00002'] = site.details['00002'].replace('Mechanical Contractor  CR999991', 'Mechanical Contractor  CR999993');
    const changed = await ingestAccelaPermits(SITE, context(db, site.fetch, NEXT_DAY, rerun.cursor));
    expect(changed.rowsChanged).toBe(1);
    expect(site.detailCalls).toEqual(['00002']);
    expect(await permit(db, 'BLD-99-00002RM')).toMatchObject({
      status: 'finaled',
      contractor_license_number: 'CR999993',
      fetched_at: NEXT_DAY,
      changed_at: NEXT_DAY,
    });
    const keys = await db.prepare("SELECT shared_key FROM people_index WHERE role = 'permit_contractor' ORDER BY shared_key").all();
    expect(keys.results).toEqual([{ shared_key: 'CR999993' }, { shared_key: 'EA999992' }]);
  });

  it('searches the last year every 30 days', async () => {
    const { db, site, result } = await firstLoad();
    site.windows.length = 0;
    const later = '2099-02-04T15:00:00Z';
    const refresh = await ingestAccelaPermits(NEAR_SITE, context(db, site.fetch, later, result.cursor));
    expect(refresh).toEqual({ done: true, cursor: JSON.stringify({ lastRefreshAt: later }), rowsChanged: 0 });
    expect(site.windows[0]).toBe('2098-12-25/2098-12-31');

    const db2 = createTestDb();
    const site2 = fakeAccela();
    const cursor = JSON.stringify({ lastRefreshAt: '2098-01-01T00:00:00Z' });
    await ingestAccelaPermits(SITE, context(db2, site2.fetch, NOW, cursor));
    expect(site2.windows[0]).toBe('2098-01-05/2098-01-11');
  });

  it('starts Maplewood at January 1999', async () => {
    const site = fakeAccela();
    const stop: SourceFetch = async (url, init) => {
      if (site.windows.length > 0) throw new Error('stop');
      return site.fetch(url, init);
    };
    await expect(maplewoodPermits.run(context(createTestDb(), stop, NOW))).rejects.toThrow('stop');
    expect(site.windows).toEqual(['1999-01-01/1999-01-07']);
  });

  it('resumes a window cut short by the tick budget without fetching stored records again', async () => {
    const db = createTestDb();
    const site = fakeAccela();
    const cut = await ingestAccelaPermits(NEAR_SITE, context(db, site.fetch, NOW, null, 2));
    expect(cut.done).toBe(false);
    expect(JSON.parse(cut.cursor ?? '')).toEqual({
      lastRefreshAt: null,
      pass: { refresh: true, startedAt: NOW, from: '2099-01-01', to: '2099-01-05' },
    });
    expect(site.detailCalls).toEqual(['00001', '00002']);
    const rest = await ingestAccelaPermits(NEAR_SITE, context(db, site.fetch, NOW, cut.cursor));
    expect(rest).toEqual({ done: true, cursor: JSON.stringify({ lastRefreshAt: NOW }), rowsChanged: 1 });
    expect(site.detailCalls).toEqual(['00001', '00002', '00003']);
  });

  it('passes over a page of only temporary applications and keeps a contact whose name normalizes to nothing out of people_index', async () => {
    const db = createTestDb();
    const site = fakeAccela([
      FIXTURE.results[0],
      FIXTURE.results[1].replace(/<tr class="ACA_TabRow_Odd[\s\S]*?(?=<tr class="ACA_TabRow_Even)/, ''),
    ]);
    site.details['00001'] = FIXTURE.details['00001'].replace('EXAMPLE COMMONS LLC', '--');
    const result = await ingestAccelaPermits(NEAR_SITE, context(db, site.fetch, NOW));
    expect(result.rowsChanged).toBe(2);
    expect(site.detailCalls).toEqual(['00001', '00002']);
    const owner = await db.prepare("SELECT name, name_norm FROM permit_contacts WHERE name = '--'").first();
    expect(owner).toEqual({ name: '--', name_norm: null });
    expect(await db.prepare("SELECT COUNT(*) AS n FROM people_index WHERE name = '--'").first()).toEqual({ n: 0 });
  });

  it('stops before searching when the tick has no budget left', async () => {
    const site = fakeAccela();
    const result = await ingestAccelaPermits(NEAR_SITE, context(createTestDb(), site.fetch, NOW, null, 0));
    expect(result.done).toBe(false);
    expect(site.windows).toEqual([]);
  });

  it(`fetches at most ${MAX_DETAILS_PER_RUN} detail pages a run`, async () => {
    const [row] = /<tr class="ACA_TabRow_Even[\s\S]*?<\/td>\n\t\t<\/tr>/.exec(FIXTURE.results[0]) ?? [''];
    const pageCount = MAX_DETAILS_PER_RUN / 10 + 1;
    const pages = Array.from({ length: pageCount }, (_, page) => {
      const rows = Array.from({ length: 10 }, (_, index) => row.replace(/BLD-99-00002RM/g, `BLD-99-${page}-${index}`)).join('');
      const html = FIXTURE.results[0]
        .replace('VIEWSTATE+PAGE1=', `VIEWSTATE+PAGE${page + 1}=`)
        .replace(/<tr class="ACA_TabRow_Odd[\s\S]*<\/td>\n\t\t<\/tr>(?=<tr class="ACA_Table_Pages)/, rows);
      return page === pageCount - 1 ? html.replace(/<a [^>]*>Next &gt;<\/a>/, '') : html;
    });
    const db = createTestDb();
    const site = fakeAccela(pages);
    site.anyDetail = FIXTURE.details['00002'];
    const result = await ingestAccelaPermits(NEAR_SITE, context(db, site.fetch, NOW));
    expect(result.done).toBe(false);
    expect(site.detailCalls).toHaveLength(MAX_DETAILS_PER_RUN);
    const count = await db.prepare('SELECT COUNT(*) AS n FROM permits').first<{ n: number }>();
    expect(count?.n).toBe(MAX_DETAILS_PER_RUN);
  });

  it('fails on a bad search page, a refused search, a missing or empty detail page and unreadable rows', async () => {
    const db = createTestDb();
    const site = fakeAccela();
    const run = () => ingestAccelaPermits(NEAR_SITE, context(db, site.fetch, NOW));
    site.searchStatus = 503;
    await expect(run()).rejects.toThrow('maplewood-permits: the search page answered HTTP 503');
    site.searchStatus = 200;
    site.searchPage = '<html><body>Down for maintenance</body></html>';
    await expect(run()).rejects.toThrow('maplewood-permits: the search page has no __VIEWSTATE');
    site.searchPage = FIXTURE.search_page;
    site.pages = [FIXTURE.error_page];
    await expect(run()).rejects.toThrow('maplewood-permits: the 2099-01-01 to 2099-01-05 search has no result grid');
    site.pages = FIXTURE.results;
    const { '00002': _, ...without } = FIXTURE.details;
    site.details = without;
    await expect(run()).rejects.toThrow(`maplewood-permits: ${detailUrl('00002')} answered HTTP 404`);
    site.details['00002'] = '<html><body>Record not found</body></html>';
    await expect(run()).rejects.toThrow(`maplewood-permits: ${detailUrl('00002')} has no record detail`);
    site.details['00002'] = FIXTURE.details['00002'].replace('$6,000.50', 'TBD');
    await expect(run()).rejects.toThrow(`maplewood-permits: ${detailUrl('00002')} has a non-numeric Job Value "TBD"`);
    expect(await db.prepare('SELECT COUNT(*) AS n FROM permits').first()).toEqual({ n: 0 });
    expect(() => gridRows(SITE, FIXTURE.results[0].replace('>BLD-99-00001CB<', '><'))).toThrow(
      `maplewood-permits: a result row links /MAPLEWOOD/Cap/CapDetail.aspx?Module=Building&amp;TabName=Building&amp;capID1=REC99&amp;capID2=00000&amp;capID3=00001&amp;agencyCode=MAPLEWOOD&amp;IsToShowInspection= but has no record number`,
    );
    expect(() => gridRows(SITE, FIXTURE.results[0].replace('>01/04/2099<', '>Jan 4<'))).toThrow(
      'maplewood-permits: BLD-99-00001CB has an unreadable date "Jan 4"',
    );
    expect(() => gridRows(SITE, FIXTURE.results[0].replace(/<span id="[^"]*ctl02_lblUpdatedTime"[^>]*>01\/04\/2099<\/span>/, ''))).toThrow(
      'maplewood-permits: BLD-99-00001CB has an unreadable date "null"',
    );
  });

  it('reads an unknown or missing status as other and decodes numeric entities', () => {
    const html = FIXTURE.results[0]
      .replace('lblStatus">Plan Review<', 'lblStatus">Filed<')
      .replace(/<span id="[^"]*ctl03_lblStatus">Issued<\/span>/, '')
      .replace('>Replace furnace<', '>Owner&#39;s furnace &#x2014; new<');
    const [filed, missing] = gridRows(SITE, html);
    expect(filed).toMatchObject({ status: 'other', status_raw: 'Filed' });
    expect(missing).toMatchObject({ status: 'other', status_raw: null, description: "Owner's furnace — new" });
  });

  it('reads a detail page with no sections, an empty or name-only professional and an owner with no address', () => {
    const page = (body: string) => `<span id="ctl00_PlaceHolderMain_lblRecordStatus">Issued</span>${body}`;
    const block = (label: string, inner: string) =>
      `<h1><span id="x">${label}</span></h1><span class="ACA_SmLabel ACA_SmLabel_FontSize"><table><tr><td></td><td>${inner}</td></tr></table></span>\n</div>`;
    const read = (body: string) => parseDetail(SITE, page(body), 'test');
    expect(read('')).toEqual({ applicant: null, professional: null, owner: null, jobValue: null, parcel: null });
    expect(read('<h1><span id="x">Licensed Professional:</span></h1><p>none</p>').professional).toBeNull();
    expect(read(block('Licensed Professional:', '<br/>  ')).professional).toBeNull();
    expect(read(block('Licensed Professional:', 'SOLO  BUILDER<br/>')).professional).toEqual({
      name: 'SOLO BUILDER',
      address: null,
      licenseType: null,
      licenseNumber: null,
    });
    expect(read(block('Licensed Professional:', 'SOLO BUILDER<br/> 1 MAIN ST<br/> Example City, MN, 55000<br/>')).professional).toEqual({
      name: 'SOLO BUILDER',
      address: '1 MAIN ST, Example City, MN, 55000',
      licenseType: null,
      licenseNumber: null,
    });
    expect(read(block('Licensed Professional:', 'SOLO BUILDER<br/>                General  00-00000<br/>')).professional).toEqual({
      name: 'SOLO BUILDER',
      address: null,
      licenseType: 'General',
      licenseNumber: null,
    });
    expect(read(block('Owner:', '')).owner).toBeNull();
    expect(read(block('Owner:', 'JANE Q SAMPLE')).owner).toEqual({ name: 'JANE Q SAMPLE', address: null });
  });

  it('posts every field a browser would: checked radios, chosen or first options, no buttons', () => {
    const form = formFields(SITE, FIXTURE.search_page);
    expect(form.getAll('ctl00$PlaceHolderMain$addForMyPermits$collection')).toEqual(['rdoNewCollection']);
    expect(form.get('ctl00$PlaceHolderMain$ddlSearchType')).toBe('0');
    expect(form.get('ctl00$PlaceHolderMain$generalSearchForm$ddlGSPermitType')).toBe('');
    expect(form.get('ctl00$PlaceHolderMain$generalSearchForm$txtGSPermitNumber')).toBe('');
    expect(form.has('ctl00$PlaceHolderMain$shWorkLocation$btnSearch')).toBe(false);
    expect(form.get('Submit')).toBe('Submit');
    const bare = formFields(
      SITE,
      '<input name="__VIEWSTATE" value="a&amp;b"><select name="s"></select><select id="t"><option>x</option></select>',
    );
    expect([...bare.entries()]).toEqual([
      ['__VIEWSTATE', 'a&b'],
      ['s', ''],
    ]);
  });

  it('moves a leading street direction last and needs a house number and a city', () => {
    expect(addressNorm('1705 North Atlantic Street, Maplewood MN 55109')).toBe('1705 ATLANTIC ST N|MAPLEWOOD');
    expect(addressNorm('100 North Street, Maplewood MN 55109')).toBe('100 N ST|MAPLEWOOD');
    expect(addressNorm('County Road B, Maplewood MN 55109')).toBeNull();
    expect(addressNorm('1705 Atlantic Street')).toBeNull();
    expect(addressNorm(null)).toBeNull();
  });

  it('reads the real result grid and detail pages', () => {
    const delta = readFileSync(join(SAMPLES, 'search-results-delta.txt'), 'utf8');
    const rows = gridRows(SITE, delta);
    expect(rows).toHaveLength(10);
    expect(rows[0]).toEqual({
      permit_number: 'BLD-26-03193RB',
      agency_id: 'city-maplewood',
      city_name: 'Maplewood',
      county_fips: '27123',
      permit_type: 'Residential Interior Remodel',
      work_type: 'Interior Remodel',
      description:
        'basement shower to shower replacement - **There is a plbg permit entered to be paid/issued once bldg permit is approved 12/4 -JS**',
      status: 'applied',
      status_raw: 'Plan Review',
      applied_on: '2026-12-04',
      expires_on: null,
      address: '1705 North Atlantic Street, Maplewood MN 55109',
      address_norm: '1705 ATLANTIC ST N|MAPLEWOOD',
      detail_url:
        'https://aca-prod.accela.com/MAPLEWOOD/Cap/CapDetail.aspx?Module=Building&TabName=Building&capID1=REC26&capID2=00000&capID3=005GZ&agencyCode=MAPLEWOOD&IsToShowInspection=',
    });
    expect(nextPage(delta)).toBe(NEXT);
    expect(nextPage(FIXTURE.results[1])).toBeNull();

    const placeholder = parseDetail(SITE, readFileSync(join(SAMPLES, 'capdetail-BLD-26-03192CB.html'), 'utf8'), 'sample');
    expect(placeholder).toEqual({
      applicant: null,
      professional: null,
      owner: { name: 'LAKEVIEW COMMONS SR LIVING LLC', address: '1200 LAKEWOOD DR N, SAINT PAUL MN 55119' },
      jobValue: 25000,
      parcel: '252922210008',
    });
    const licensed = parseDetail(SITE, readFileSync(join(SAMPLES, 'capdetail-BLD-26-03166RE.html'), 'utf8'), 'sample');
    expect(licensed).toEqual({
      applicant: null,
      professional: {
        name: 'NORTHLAND ELECTRIC LLC',
        address: '7705 AQUILA AVE N, Brooklyn Park, MN, 55445',
        licenseType: 'Class A Electrical Contractor',
        licenseNumber: 'EA807196',
      },
      owner: { name: 'SHUEFONG VANG', address: '1854 KENWOOD DR E, MAPLEWOOD MN 55117' },
      jobValue: null,
      parcel: '172922410065',
    });
  });
});
