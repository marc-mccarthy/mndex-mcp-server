import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ATTENDANCE_AREAS_URL, DISTRICTS_URL, NCES_SCHOOLS_URL, PROGRAM_LOCATIONS_URL } from '../src/tools/school-info.js';
import { LIVE_SOURCE_INFO } from '../src/tools/sources.js';
import { ANONYMOUS, callTool, type ToolResult } from './bid-rows.js';
import { createTestDb } from './d1.js';
import { LIVE_ENV, mockFetch } from './live.js';

const read = (name: string) => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8'));
const MDE = read('mde-schools') as Record<'program_locations' | 'district_boundaries' | 'attendance_areas', { features: unknown[] }>;
const NCES = read('nces-ccd') as Record<'school_characteristics', { features: unknown[] }>;
const MDE_NAME = LIVE_SOURCE_INFO['mde-schools'].name;
const NCES_NAME = LIVE_SOURCE_INFO['nces-ccd'].name;

type Layers = Partial<Record<'schools' | 'districts' | 'areas' | 'nces', unknown>>;

const DEFAULT_LAYERS: Layers = {
  schools: MDE.program_locations,
  districts: MDE.district_boundaries,
  areas: MDE.attendance_areas,
  nces: NCES.school_characteristics,
};

function layerBody(url: string, layers: Layers): unknown {
  if (url.startsWith(PROGRAM_LOCATIONS_URL)) return layers.schools;
  if (url.startsWith(DISTRICTS_URL)) return layers.districts;
  if (url.startsWith(ATTENDANCE_AREAS_URL)) return layers.areas;
  if (url.startsWith(NCES_SCHOOLS_URL)) return layers.nces;
  throw new Error(`unexpected url ${url}`);
}

const mockLayers = (layers: Layers = DEFAULT_LAYERS) =>
  mockFetch((url) => new Response(JSON.stringify(layerBody(url, { ...DEFAULT_LAYERS, ...layers }))));

const call = (db: D1Database, args: Record<string, unknown>) =>
  callTool(db, 'mndex_school_info', args, async () => null, ANONYMOUS, LIVE_ENV);

function body(result: ToolResult) {
  const [content] = result.content as { type: string; text: string }[];
  return JSON.parse(content.text) as {
    schools: Record<string, unknown>[];
    serving?: Record<string, unknown>;
    fetched_at: string;
    next_cursor: string | null;
  };
}

const names = (result: ToolResult) => body(result).schools.map((school) => school.name);
const errorText = (result: ToolResult) => (result.content as { text: string }[])[0].text;
const urls = (fetchMock: ReturnType<typeof mockFetch>) => fetchMock.mock.calls.map(([url]) => url);
const params = (url: string) => Object.fromEntries(new URL(url).searchParams);
const schoolQuery = (fetchMock: ReturnType<typeof mockFetch>) =>
  params(
    urls(fetchMock)
      .filter((url) => url.startsWith(PROGRAM_LOCATIONS_URL))
      .at(-1) as string,
  );

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('mndex_school_info', () => {
  it('lists schools in name order and joins NCES enrollment on the NCES id', async () => {
    const fetchMock = mockLayers();
    const result = await call(createTestDb(), {});
    expect(result.isError).toBeFalsy();
    const [elementary, academy] = body(result).schools;
    expect(elementary).toEqual({
      id: '9999-03-101',
      name: 'Example Lake Elementary',
      address: '100 Sample St, Testville, MN 55000',
      type: 'Public',
      grades: 'KG-5',
      magnet: false,
      district: 'Testville',
      county: 'Sample',
      county_fips: '27999',
      website: 'https://example.org/elementary',
      school_year: 'SY2025-26',
      nces_id: '279999000001',
      latitude: 45.1,
      longitude: -93.1,
      enrollment: {
        survey_year: '2024-2025',
        district_name: 'TESTVILLE PUBLIC SCHOOL DISTRICT',
        level: 'Elementary',
        school_type: 'Regular School',
        charter: false,
        status: 'Open',
        locale: '21-Suburb: Large',
        phone: '(555) 555-0100',
        students: 300,
        by_grade: { KG: 50, G01: 50, G02: 50, G03: 50, G04: 50, G05: 50 },
        by_race: { american_indian: 3, asian: 30, black: 27, hispanic: 30, pacific_islander: 0, two_or_more: 15, white: 195 },
        teachers_fte: 20,
        student_teacher_ratio: 15,
        free_lunch: 60,
        reduced_lunch: 20,
        free_or_reduced_lunch: 80,
        source: { id: 'nces-ccd', name: NCES_NAME, link: LIVE_SOURCE_INFO['nces-ccd'].url, as_of: '2024-2025' },
      },
      source: {
        id: 'mde-schools',
        name: MDE_NAME,
        link: LIVE_SOURCE_INFO['mde-schools'].url,
        as_of: new Date(1650000000000).toISOString(),
      },
    });
    expect(academy).toMatchObject({ name: 'Sample Academy', type: 'Private or Nonpublic', website: null, nces_id: null, enrollment: null });
    expect(body(result)).not.toHaveProperty('serving');
    expect(body(result).next_cursor).toBeNull();
    expect(urls(fetchMock)).toHaveLength(2);
    expect(schoolQuery(fetchMock)).toMatchObject({
      f: 'json',
      where: '1=1',
      outSR: '4326',
      orderByFields: 'gisname,objectid',
      resultOffset: '0',
      resultRecordCount: '21',
    });
    expect(params(urls(fetchMock)[1])).toMatchObject({ where: "NCESSCH IN ('279999000001')", returnGeometry: 'false' });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ headers: expect.objectContaining({ 'User-Agent': LIVE_ENV.SOURCE_USER_AGENT }) }),
    );
  });

  it('builds the where clause from name, city, county, district and type, escaping quotes', async () => {
    const fetchMock = mockLayers();
    await call(createTestDb(), {
      name: "  O'Brien  lake",
      city: 'St. Paul',
      county: 'Sample County',
      district: 'north st',
      type: 'nonpublic',
    });
    expect(schoolQuery(fetchMock).where).toBe(
      [
        '1=1',
        "(UPPER(gisname) LIKE '%O''BRIEN%' OR UPPER(mdename) LIKE '%O''BRIEN%')",
        "(UPPER(gisname) LIKE '%LAKE%' OR UPPER(mdename) LIKE '%LAKE%')",
        "UPPER(gisaddr) LIKE '%, ST. PAUL, MN%'",
        "UPPER(countyname) = 'SAMPLE'",
        "UPPER(locdistname) LIKE '%NORTH%'",
        "UPPER(locdistname) LIKE '%ST%'",
        "pubpriv = 'Private or Nonpublic'",
      ].join(' AND '),
    );
    await call(createTestDb(), { type: 'public' });
    expect(schoolQuery(fetchMock).where).toBe("1=1 AND pubpriv = 'Public'");
  });

  it('searches near a point and names the district and attendance-area schools serving it', async () => {
    const fetchMock = mockLayers();
    const result = await call(createTestDb(), { latitude: 45.1, longitude: -93.1, radius_miles: 3 });
    // ArcGIS applies the radius; the mock does not, so the tool still reports the far school's distance.
    expect(body(result).schools.map((school) => [school.name, school.distance_miles])).toEqual([
      ['Example Lake Elementary', 0],
      ['Sample Academy', 8.5],
    ]);
    expect(body(result).serving).toEqual({
      district: { name: 'Testville Public School District', id: '9999-03', website: 'https://example.org/' },
      attendance_area: {
        district: 'Testville Public School District',
        elementary: { name: 'Example Lake Elementary', more_than_one: false },
        middle: null,
        high: { name: 'Testville High', more_than_one: false },
      },
    });
    const point = { geometry: '-93.1,45.1', geometryType: 'esriGeometryPoint', inSR: '4326', spatialRel: 'esriSpatialRelIntersects' };
    expect(schoolQuery(fetchMock)).toMatchObject({ ...point, distance: '3', units: 'esriSRUnit_StatuteMile' });
    for (const url of urls(fetchMock).filter((u) => u.startsWith(DISTRICTS_URL) || u.startsWith(ATTENDANCE_AREAS_URL))) {
      expect(params(url)).toMatchObject({ ...point, returnGeometry: 'false' });
    }
    expect(urls(fetchMock)).toHaveLength(4);
    await call(createTestDb(), { latitude: 45.1, longitude: -93.1 });
    expect(schoolQuery(fetchMock).distance).toBe('10');
  });

  it('answers with empty serving parts, a missing school point and no NCES call when no id joins', async () => {
    const academy = (MDE.program_locations.features as { attributes: Record<string, unknown> }[])[1];
    const bare = { attributes: { formid: '1-01-1', web_url: '', magnet: 'YES', fed_schnum: null }, geometry: null };
    const fetchMock = mockLayers({
      schools: { features: [academy, bare, {}] },
      districts: { features: [{ attributes: { prefname: 'X', formid: '1-01', web_url: 'NA' } }] },
      areas: { features: [] },
    });
    const result = await call(createTestDb(), { latitude: 45.1, longitude: -93.1 });
    expect(urls(fetchMock).some((url) => url.startsWith(NCES_SCHOOLS_URL))).toBe(false);
    expect(body(result).serving).toEqual({ district: { name: 'X', id: '1-01', website: null }, attendance_area: null });
    const [, second, third] = body(result).schools;
    expect(second).toMatchObject({ id: '1-01-1', name: null, website: null, magnet: true, latitude: null, longitude: null });
    expect(second).not.toHaveProperty('distance_miles');
    expect(second.source).toMatchObject({ as_of: body(result).fetched_at });
    expect(third).toMatchObject({ id: null, nces_id: null, enrollment: null });

    mockLayers({
      districts: { features: [] },
      nces: { features: [{ attributes: { NCESSCH: '279999000001', MEMBER: -1, CHARTER_TEXT: 'Yes' } }, {}] },
    });
    const sparse = await call(createTestDb(), { latitude: 45.2, longitude: -93.2 });
    expect(body(sparse).serving?.district).toBeNull();
    expect(body(sparse).schools[0].enrollment).toMatchObject({
      survey_year: null,
      students: null,
      charter: true,
      by_grade: {},
      source: { as_of: 'unknown' },
    });
    mockLayers({ nces: { features: [{ attributes: { NCESSCH: '279999000001', CHARTER_TEXT: 'N/A' } }] } });
    expect(body(await call(createTestDb(), {})).schools[0].enrollment).toMatchObject({ charter: null });
  });

  it('keeps the NCES id but gives no enrollment when NCES has no row for it', async () => {
    mockLayers({ nces: { features: [] } });
    const [elementary] = body(await call(createTestDb(), {})).schools;
    expect(elementary).toMatchObject({ name: 'Example Lake Elementary', nces_id: '279999000001', enrollment: null });
  });

  it('pages with next_cursor', async () => {
    const fetchMock = mockLayers();
    const db = createTestDb();
    const first = await call(db, { limit: 1 });
    expect(names(first)).toEqual(['Example Lake Elementary']);
    expect(body(first).next_cursor).toBe('1');
    expect(schoolQuery(fetchMock)).toMatchObject({ resultOffset: '0', resultRecordCount: '2' });
    fetchMock.mockClear();
    await call(db, { limit: 1, cursor: '1' });
    expect(schoolQuery(fetchMock)).toMatchObject({ resultOffset: '1', resultRecordCount: '2' });
  });

  it('answers a repeat query from live_cache for a day', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-07T12:00:00Z') });
    const fetchMock = mockLayers();
    const db = createTestDb();
    const first = await call(db, { name: 'Lake', city: 'Testville' });
    vi.setSystemTime(new Date('2026-12-08T11:59:00Z'));
    expect(await call(db, { name: ' lake ', city: 'TESTVILLE' })).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.setSystemTime(new Date('2026-12-08T12:00:01Z'));
    await call(db, { name: 'lake', city: 'testville' });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('reports a source failure as a tool error and refuses bad input', async () => {
    const db = createTestDb();
    mockFetch(() => new Response('down', { status: 500 }));
    expect(errorText(await call(db, {}))).toBe(`school_info failed: ${MDE_NAME} answered HTTP 500`);
    mockLayers({ schools: { error: { code: 400, message: 'Invalid query' } } });
    expect(errorText(await call(db, { name: 'a' }))).toBe(`school_info failed: ${MDE_NAME} refused the query: Invalid query`);
    mockLayers({ schools: { error: {} } });
    expect(errorText(await call(db, { name: 'b' }))).toBe(`school_info failed: ${MDE_NAME} refused the query: no message`);
    mockLayers({ schools: null });
    expect(errorText(await call(db, { name: 'c' }))).toBe(`school_info failed: ${MDE_NAME} sent no features list`);
    mockLayers({ nces: {} });
    expect(errorText(await call(db, { name: 'd' }))).toBe(`school_info failed: ${NCES_NAME} sent no features list`);
    const fetchMock = mockLayers();
    expect(errorText(await call(db, { latitude: 45 }))).toBe('give latitude and longitude together');
    expect((await call(db, { name: "100% o'clock" })).isError).toBe(true);
    expect((await call(db, { city: 'a_b' })).isError).toBe(true);
    expect((await call(db, { type: 'charter' })).isError).toBe(true);
    expect((await call(db, { limit: 51 })).isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
