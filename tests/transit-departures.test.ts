import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LIVE_SOURCE_INFO } from '../src/tools/sources.js';
import { NEXTRIP_URL } from '../src/tools/transit-departures.js';
import { ANONYMOUS, callTool, type ToolResult } from './bid-rows.js';
import { createTestDb } from './d1.js';
import { json, LIVE_ENV, mockFetch } from './live.js';

const FIXTURE = JSON.parse(readFileSync(new URL('../fixtures/metro-transit.json', import.meta.url), 'utf8')) as {
  departures: { stops: unknown[]; alerts: unknown[]; departures: Record<string, unknown>[] };
};
const STOP = FIXTURE.departures;
const SOURCE_NAME = LIVE_SOURCE_INFO['metro-transit'].name;

const call = (db: D1Database, args: Record<string, unknown>) =>
  callTool(db, 'mndex_transit_departures', args, async () => null, ANONYMOUS, LIVE_ENV);

function body(result: ToolResult) {
  const [content] = result.content as { type: string; text: string }[];
  return JSON.parse(content.text) as {
    stop: Record<string, unknown> | null;
    alerts: Record<string, unknown>[];
    departures: Record<string, unknown>[];
    fetched_at: string;
    source: Record<string, unknown>;
  };
}

const routes = (result: ToolResult) => body(result).departures.map((d) => d.route);
const errorText = (result: ToolResult) => (result.content as { text: string }[])[0].text;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('mndex_transit_departures', () => {
  it("returns a stop's departures, stop and alerts with their fields", async () => {
    const fetchMock = mockFetch(json({ ...STOP, alerts: [{ stop_closed: true, alert_text: 'Stop moved' }, {}] }));
    const result = await call(createTestDb(), { stop_id: 90001 });
    expect(result.isError).toBeFalsy();
    expect(body(result).stop).toEqual({ stop_id: 90001, description: 'Example Station', latitude: 44.9, longitude: -93.1 });
    expect(body(result).alerts).toEqual([
      { text: 'Stop moved', stop_closed: true },
      { text: null, stop_closed: false },
    ]);
    expect(body(result).departures).toEqual([
      {
        route: 'Example',
        route_id: '901',
        direction: 'WB',
        destination: 'Sampleton',
        departs_at: new Date(1796645400 * 1000).toISOString(),
        departure_text: '3 Min',
        real_time: true,
        gate: null,
        terminal: null,
        agency_id: 0,
        trip_id: '900001',
      },
      expect.objectContaining({ route: '999', real_time: false, departure_text: '6:30' }),
    ]);
    expect(body(result).source).toEqual({
      id: 'metro-transit',
      name: SOURCE_NAME,
      link: LIVE_SOURCE_INFO['metro-transit'].url,
      as_of: body(result).fetched_at,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      `${NEXTRIP_URL}/90001`,
      expect.objectContaining({ headers: expect.objectContaining({ 'User-Agent': LIVE_ENV.SOURCE_USER_AGENT }) }),
    );
  });

  it('filters by route number or name and limits the list', async () => {
    mockFetch(json(STOP));
    const db = createTestDb();
    expect(routes(await call(db, { stop_id: 90001, route: '999' }))).toEqual(['999']);
    expect(routes(await call(db, { stop_id: 90001, route: 'example' }))).toEqual(['Example']);
    expect(routes(await call(db, { stop_id: 90001, route: '901' }))).toEqual(['Example']);
    expect(routes(await call(db, { stop_id: 90001, route: '5' }))).toEqual([]);
    expect(routes(await call(db, { stop_id: 90001, limit: 1 }))).toEqual(['Example']);
  });

  it('matches "Example Line" and "Route 999" to their routes', async () => {
    mockFetch(json(STOP));
    const db = createTestDb();
    expect(routes(await call(db, { stop_id: 90001, route: 'Example Line' }))).toEqual(['Example']);
    expect(routes(await call(db, { stop_id: 90001, route: 'route 999' }))).toEqual(['999']);
  });

  it('answers a stop with no stop row, alerts or fields', async () => {
    mockFetch(json({ stops: null, alerts: null, departures: [{}] }));
    const db = createTestDb();
    const result = await call(db, { stop_id: 5 });
    expect(body(result).stop).toBeNull();
    expect(body(result).alerts).toEqual([]);
    expect(body(result).departures).toEqual([
      {
        route: null,
        route_id: null,
        direction: null,
        destination: null,
        departs_at: null,
        departure_text: null,
        real_time: false,
        gate: null,
        terminal: null,
        agency_id: null,
        trip_id: null,
      },
    ]);
    expect(routes(await call(db, { stop_id: 5, route: '5' }))).toEqual([]);
    mockFetch(json({ stops: [{}], departures: [] }));
    expect(body(await call(db, { stop_id: 6 })).stop).toEqual({ stop_id: 6, description: null, latitude: null, longitude: null });
  });

  it('answers a repeat query from live_cache for 30 seconds', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-07T12:00:00Z') });
    const fetchMock = mockFetch(json(STOP));
    const db = createTestDb();
    const first = await call(db, { stop_id: 90001, route: 'Example' });
    vi.setSystemTime(new Date('2026-12-07T12:00:29Z'));
    expect(await call(db, { stop_id: 90001, route: ' EXAMPLE' })).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date('2026-12-07T12:00:31Z'));
    await call(db, { stop_id: 90001, route: 'example' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('reports a source failure as a tool error and refuses bad input', async () => {
    const db = createTestDb();
    mockFetch(() => new Response('bad stop', { status: 400 }));
    expect(errorText(await call(db, { stop_id: 1 }))).toBe(`transit_departures failed: ${SOURCE_NAME} answered HTTP 400`);
    mockFetch(json({ stops: [] }));
    expect(errorText(await call(db, { stop_id: 2 }))).toBe(`transit_departures failed: ${SOURCE_NAME} sent no departures list`);
    const fetchMock = mockFetch(json(null));
    expect(errorText(await call(db, { stop_id: 3 }))).toBe(`transit_departures failed: ${SOURCE_NAME} sent no departures list`);
    expect((await call(db, {})).isError).toBe(true);
    expect((await call(db, { stop_id: 0 })).isError).toBe(true);
    expect((await call(db, { stop_id: '56026/../routes' })).isError).toBe(true);
    expect((await call(db, { stop_id: 1, limit: 51 })).isError).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
