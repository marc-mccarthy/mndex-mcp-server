import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DISCLAIMER, LAYER_URLS } from '../src/tools/impaired-waters.js';
import { LIVE_SOURCE_INFO } from '../src/tools/sources.js';
import { ANONYMOUS, callTool, type ToolResult } from './bid-rows.js';
import { createTestDb } from './d1.js';
import { LIVE_ENV, mockFetch } from './live.js';

const FIXTURE = JSON.parse(readFileSync(new URL('../fixtures/mpca-impaired-waters.json', import.meta.url), 'utf8')) as Record<
  'impaired_lakes' | 'impaired_streams',
  { features: unknown[] }
>;
const INFO = LIVE_SOURCE_INFO['mpca-impaired-waters'];
const SOURCE = { id: 'mpca-impaired-waters', name: INFO.name, link: INFO.url, as_of: '2024-04-25' };

type Layers = Partial<Record<'lake' | 'stream', unknown>>;

const mockLayers = (layers: Layers = {}) =>
  mockFetch((url) => {
    const all: Layers = { lake: FIXTURE.impaired_lakes, stream: FIXTURE.impaired_streams, ...layers };
    if (url.startsWith(LAYER_URLS.lake)) return new Response(JSON.stringify(all.lake));
    if (url.startsWith(LAYER_URLS.stream)) return new Response(JSON.stringify(all.stream));
    throw new Error(`unexpected url ${url}`);
  });

const call = (db: D1Database, args: Record<string, unknown>) =>
  callTool(db, 'mndex_impaired_waters', args, async () => null, ANONYMOUS, LIVE_ENV);

function body(result: ToolResult) {
  const [content] = result.content as { type: string; text: string }[];
  return JSON.parse(content.text) as {
    results: Record<string, unknown>[];
    total: number;
    next_cursor: string | null;
    disclaimer: string;
    fetched_at: string;
  };
}

const names = (result: ToolResult) => body(result).results.map((water) => water.name);
const errorText = (result: ToolResult) => (result.content as { text: string }[])[0].text;
const params = (url: string) => Object.fromEntries(new URL(url).searchParams);
const urls = (fetchMock: ReturnType<typeof mockFetch>) => fetchMock.mock.calls.map(([url]) => url);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('mndex_impaired_waters', () => {
  it('lists matching lakes and streams in name order with their impairments, source and disclaimer', async () => {
    const fetchMock = mockLayers();
    const result = await call(createTestDb(), { county: 'Testville' });
    expect(result.isError).toBeFalsy();
    expect(names(result)).toEqual(['Example', 'Example Creek', 'Sample']);
    const [lake, creek, sample] = body(result).results;
    expect(lake).toEqual({
      auid: '99-0001-00',
      type: 'lake',
      name: 'Example',
      location: '2 MI N OF TESTVILLE',
      county: 'Testville',
      category: '5',
      category_description: 'Impaired and a TMDL study is required.',
      use_class: '2B',
      area_acres: 120.5,
      impairments: ['Hg-F', 'Nutrients'],
      new_in_2024: ['Nutrients'],
      tmdl_approved: [],
      tmdl_needed: ['Hg-F', 'Nutrients'],
      affected_uses: ['AQC', 'AQR'],
      listings: [
        { code: 'hg_f', first_listed: 2018, affected_use: 'AQC' },
        { code: 'nutrients', first_listed: 2024, affected_use: 'AQR' },
      ],
      watershed: 'Sample River',
      huc_8: '07999999',
      basin: 'Sample River Basin',
      indian_reservation: null,
      source: SOURCE,
    });
    expect(creek).toMatchObject({
      type: 'stream',
      length_miles: 6.4,
      listings: [{ code: 'e_coli', first_listed: 2024, affected_use: 'AQR' }],
    });
    expect(creek).not.toHaveProperty('area_acres');
    expect(sample).toMatchObject({
      tmdl_approved: ['Nutrients'],
      listings: [{ code: 'nutrients', first_listed: 2012, affected_use: 'AQR' }],
    });
    expect(body(result)).toMatchObject({ total: 3, next_cursor: null, disclaimer: DISCLAIMER });
    expect(DISCLAIMER).toContain('must include a copy of this disclaimer');
    expect(urls(fetchMock)).toHaveLength(2);
    expect(params(urls(fetchMock)[0])).toEqual({
      f: 'json',
      where: "UPPER(county) LIKE '%TESTVILLE%'",
      outFields: '*',
      returnGeometry: 'false',
      orderByFields: 'name,auid',
    });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ headers: expect.objectContaining({ 'User-Agent': LIVE_ENV.SOURCE_USER_AGENT }) }),
    );
  });

  it('builds the where clause from name, county, auid and impairment words, escaping quotes', async () => {
    const fetchMock = mockLayers();
    await call(createTestDb(), {
      name: "  O'Neil  lake ",
      county: 'Sample County',
      auid: '27-0133-00',
      impairment: 'e. coli',
      type: 'stream',
    });
    expect(urls(fetchMock)).toHaveLength(1);
    expect(urls(fetchMock)[0].startsWith(LAYER_URLS.stream)).toBe(true);
    expect(params(urls(fetchMock)[0]).where).toBe(
      [
        "UPPER(name) LIKE '%O''NEIL%'",
        "UPPER(county) LIKE '%SAMPLE%'",
        "UPPER(auid) LIKE '27-0133-%'",
        "UPPER(imp_param) LIKE '%E.%'",
        "UPPER(imp_param) LIKE '%COLI%'",
      ].join(' AND '),
    );
  });

  it('ignores the word lake beside other name words, and matches a reach or bay id exactly', async () => {
    const fetchMock = mockLayers();
    await call(createTestDb(), { name: 'Lake Minnetonka', auid: '07010206-539', type: 'lake' });
    await call(createTestDb(), { name: 'lake', type: 'lake' });
    expect(urls(fetchMock).map((url) => params(url).where)).toEqual([
      "UPPER(name) LIKE '%MINNETONKA%' AND UPPER(auid) = '07010206-539'",
      "UPPER(name) LIKE '%LAKE%'",
    ]);
  });

  it('asks only the lake layer for lakes', async () => {
    const fetchMock = mockLayers();
    const result = await call(createTestDb(), { auid: '99-0002-00', type: 'lake' });
    expect(urls(fetchMock)).toEqual([expect.stringMatching(/\/13\/query\?/)]);
    expect(names(result)).toEqual(['Example', 'Sample']);
  });

  it('pages through the matches and serves later pages from live_cache', async () => {
    const fetchMock = mockLayers();
    const db = createTestDb();
    const first = await call(db, { county: 'Testville', limit: 2 });
    expect(names(first)).toEqual(['Example', 'Example Creek']);
    expect(body(first).next_cursor).toBe('2');
    const second = await call(db, { county: 'testville county', limit: 2, cursor: '2' });
    expect(names(second)).toEqual(['Sample']);
    expect(body(second)).toMatchObject({ total: 3, next_cursor: null, fetched_at: body(first).fetched_at });
    expect(urls(fetchMock)).toHaveLength(2);
  });

  it('orders unnamed waters first and breaks name ties by auid', async () => {
    mockLayers({
      lake: {
        features: [
          { attributes: { auid: '99-0009-00', name: 'Twin' } },
          { attributes: { auid: '99-0008-00', name: 'Twin', reach_desc: 'None', county: '' } },
          { attributes: null },
          { attributes: { name: 'Twin' } },
          { attributes: { auid: '99-0007-00', name: 'Twin' } },
        ],
      },
      stream: { features: [] },
    });
    const result = await call(createTestDb(), { name: 'twin' });
    expect(body(result).results.map((water) => [water.name, water.auid])).toEqual([
      [null, null],
      ['Twin', null],
      ['Twin', '99-0007-00'],
      ['Twin', '99-0008-00'],
      ['Twin', '99-0009-00'],
    ]);
    expect(body(result).results[3]).toMatchObject({ location: null, county: null, area_acres: null, impairments: [], listings: [] });
  });

  it('needs at least one filter', async () => {
    const fetchMock = mockLayers();
    const result = await call(createTestDb(), { type: 'lake' });
    expect(result.isError).toBe(true);
    expect(errorText(result)).toBe('give at least one of name, county, auid or impairment');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses input outside the schema', async () => {
    mockLayers();
    const result = await call(createTestDb(), { name: 'x%27 OR 1=1--', auid: "1' OR '1" });
    expect(result.isError).toBe(true);
  });

  it('refuses a name, county or impairment with no letter or digit', async () => {
    const fetchMock = mockLayers();
    for (const args of [{ name: '   ' }, { county: ' . ' }, { impairment: "'-" }]) {
      expect((await call(createTestDb(), args)).isError, JSON.stringify(args)).toBe(true);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('asks for a narrower search when a layer has more matches than one query returns', async () => {
    mockLayers({ stream: { features: [], exceededTransferLimit: true } });
    const result = await call(createTestDb(), { impairment: 'mercury' });
    expect(result.isError).toBe(true);
    expect(errorText(result)).toBe('impaired_waters failed: too many waters match; narrow the search by name, county or impairment');
  });

  it('reports a refused query, a missing features list and a failed fetch as errors, never an empty result', async () => {
    mockLayers({ lake: { error: { message: 'Invalid query' } } });
    expect(errorText(await call(createTestDb(), { name: 'pine' }))).toBe(
      `impaired_waters failed: ${INFO.name} refused the query: Invalid query`,
    );
    mockLayers({ lake: { error: {} } });
    expect(errorText(await call(createTestDb(), { name: 'pine' }))).toBe(
      `impaired_waters failed: ${INFO.name} refused the query: no message`,
    );
    mockLayers({ stream: null });
    expect(errorText(await call(createTestDb(), { name: 'pine' }))).toBe(`impaired_waters failed: ${INFO.name} sent no features list`);
    mockFetch(() => new Response('down', { status: 503 }));
    expect(errorText(await call(createTestDb(), { name: 'pine' }))).toBe(`impaired_waters failed: ${INFO.name} answered HTTP 503`);
  });
});
