import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WZDX_URL } from '../src/tools/road-construction.js';
import { LIVE_SOURCE_INFO } from '../src/tools/sources.js';
import { ANONYMOUS, callTool, type ToolResult } from './bid-rows.js';
import { createTestDb } from './d1.js';
import { json, LIVE_ENV, mockFetch } from './live.js';

const FIXTURE = JSON.parse(readFileSync(new URL('../fixtures/mndot-wzdx.json', import.meta.url), 'utf8')) as {
  features: unknown[];
};
const BARE = { id: 'CARSx-3', type: 'Feature', properties: {}, geometry: null };
const UNNAMED_WORK = { id: 'CARSx-6', type: 'Feature', properties: { types_of_work: [{}] }, geometry: null };
const NO_ID = { type: 'Feature', properties: {}, geometry: null };
const NO_PROPERTIES = { id: 'CARSx-4', type: 'Feature', properties: null, geometry: null };
const FEED = { ...FIXTURE, features: [...FIXTURE.features, BARE, NO_ID, NO_PROPERTIES] };
const SOURCE_NAME = LIVE_SOURCE_INFO['mndot-wzdx'].name;

const call = (db: D1Database, args: Record<string, unknown>, env: Record<string, string> = LIVE_ENV) =>
  callTool(db, 'mndex_road_construction', args, async () => null, ANONYMOUS, env);

function body(result: ToolResult) {
  const [content] = result.content as { type: string; text: string }[];
  return JSON.parse(content.text) as {
    work_zones: Record<string, unknown>[];
    total: number;
    feed_updated_at: string | null;
    fetched_at: string;
    next_cursor: string | null;
  };
}

const ids = (result: ToolResult) => body(result).work_zones.map((zone) => zone.id);

const errorText = (result: ToolResult) => (result.content as { text: string }[])[0].text;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('mndex_road_construction', () => {
  it('lists every work zone, soonest start first, and maps its fields', async () => {
    const fetchMock = mockFetch(json(FEED));
    const result = await call(createTestDb(), {});
    expect(result.isError).toBeFalsy();
    expect(ids(result)).toEqual(['CARSx-3', 'CARSx-900002-1', 'CARSx-900001-1']);
    expect(body(result).work_zones[1]).toEqual({
      id: 'CARSx-900002-1',
      road_names: ['I-999'],
      direction: 'southbound',
      description: 'Road Construction',
      types_of_work: ['roadway-creation'],
      status: 'active',
      vehicle_impact: 'some-lanes-closed',
      beginning_milepost: 40,
      ending_milepost: 44.5,
      starts_at: '2026-11-01T06:00:00Z',
      ends_at: '2027-06-30T23:00:00Z',
      start_date_accuracy: 'verified',
      end_date_accuracy: 'estimated',
      updated_at: '2026-11-20T09:30:00Z',
      latitude: 44.8,
      longitude: -93.2,
      source: { id: 'mndot-wzdx', name: SOURCE_NAME, link: LIVE_SOURCE_INFO['mndot-wzdx'].url, as_of: '2026-11-20T09:30:00Z' },
    });
    expect(body(result).work_zones[0]).toMatchObject({
      road_names: [],
      direction: null,
      types_of_work: [],
      status: null,
      starts_at: null,
      ends_at: null,
      updated_at: null,
      latitude: null,
      source: { as_of: '2026-12-07T12:00:00Z' },
    });
    expect(body(result)).toMatchObject({ total: 3, feed_updated_at: '2026-12-07T12:00:00Z', next_cursor: null });
    expect(fetchMock).toHaveBeenCalledWith(
      WZDX_URL,
      expect.objectContaining({ headers: expect.objectContaining({ 'User-Agent': LIVE_ENV.SOURCE_USER_AGENT }) }),
    );
  });

  it('dates a work zone with the fetch time when the feed has no update date', async () => {
    mockFetch(json({ features: [UNNAMED_WORK, BARE] }));
    const result = await call(createTestDb(), {});
    expect(body(result).feed_updated_at).toBeNull();
    expect(ids(result)).toEqual(['CARSx-3', 'CARSx-6']);
    for (const zone of body(result).work_zones) {
      expect(zone.types_of_work).toEqual([]);
      expect(zone.source).toMatchObject({ as_of: body(result).fetched_at });
    }
  });

  it('filters by status, route, words, dates in Minnesota time, and a point and radius', async () => {
    mockFetch(json(FEED));
    const db = createTestDb();
    expect(ids(await call(db, { status: 'active' }))).toEqual(['CARSx-900002-1']);
    expect(ids(await call(db, { route: 'mn999' }))).toEqual(['CARSx-900001-1']);
    expect(ids(await call(db, { words: 'roadway  CREATION i-999' }))).toEqual(['CARSx-900002-1']);
    expect(ids(await call(db, { words: 'utility' }))).toEqual(['CARSx-900001-1']);
    expect(ids(await call(db, { from: '2026-12-10' }))).toEqual(['CARSx-3', 'CARSx-900002-1', 'CARSx-900001-1']);
    expect(ids(await call(db, { from: '2026-12-11' }))).toEqual(['CARSx-3', 'CARSx-900002-1']);
    expect(ids(await call(db, { from: '2027-07-01' }))).toEqual(['CARSx-3']);
    expect(ids(await call(db, { to: '2026-12-07' }))).toEqual(['CARSx-3', 'CARSx-900002-1', 'CARSx-900001-1']);
    expect(ids(await call(db, { to: '2026-12-06' }))).toEqual(['CARSx-3', 'CARSx-900002-1']);
    const near = await call(db, { latitude: 45.0, longitude: -93.3, radius_miles: 5 });
    expect(body(near).work_zones.map((zone) => [zone.id, zone.distance_miles])).toEqual([['CARSx-900001-1', 0]]);
    expect(ids(await call(db, { latitude: 44.7, longitude: -93.2 }))).toEqual(['CARSx-900002-1']);
  });

  it('matches a status filter by its dates for a work zone the feed gives no status', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-09T12:00:00Z') });
    const zone = (id: string, start_date: string | null, end_date: string | null) => ({
      id,
      type: 'Feature',
      properties: { start_date, end_date },
      geometry: null,
    });
    mockFetch(
      json({
        features: [
          zone('NOW', '2026-12-01T06:00:00Z', '2026-12-20T23:00:00Z'),
          zone('OPEN-ENDED', '2026-12-01T06:00:00Z', null),
          zone('LATER', '2026-12-15T06:00:00Z', '2026-12-20T23:00:00Z'),
          zone('DONE', null, '2026-12-01T23:00:00Z'),
          BARE,
        ],
      }),
    );
    const db = createTestDb();
    expect(ids(await call(db, { status: 'active' }))).toEqual(['NOW', 'OPEN-ENDED']);
    expect(ids(await call(db, { status: 'planned' }))).toEqual(['LATER']);
    expect(ids(await call(db, { status: 'completed' }))).toEqual(['DONE']);
    expect(ids(await call(db, { status: 'pending' }))).toEqual([]);
  });

  it('pages with next_cursor', async () => {
    mockFetch(json(FEED));
    const db = createTestDb();
    const first = await call(db, { limit: 2 });
    expect(ids(first)).toEqual(['CARSx-3', 'CARSx-900002-1']);
    const second = await call(db, { limit: 2, cursor: body(first).next_cursor });
    expect(ids(second)).toEqual(['CARSx-900001-1']);
    expect(body(second).next_cursor).toBeNull();
  });

  it('answers a repeat query from live_cache for 15 minutes', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-07T12:00:00Z') });
    const fetchMock = mockFetch(json(FEED));
    const db = createTestDb();
    const first = await call(db, { route: 'I-999', words: 'Road' });
    vi.setSystemTime(new Date('2026-12-07T12:14:00Z'));
    expect(await call(db, { route: 'i 999', words: ' road ' })).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date('2026-12-07T12:15:01Z'));
    await call(db, { route: 'I-999', words: 'road' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('reports a source failure as a tool error and refuses bad input', async () => {
    const db = createTestDb();
    mockFetch(() => new Response('down', { status: 500 }));
    expect(errorText(await call(db, {}))).toBe(`road_construction failed: ${SOURCE_NAME} answered HTTP 500`);
    const fetchMock = mockFetch(json({ road_event_feed_info: {} }));
    expect(errorText(await call(db, {}))).toBe(`road_construction failed: ${SOURCE_NAME} sent no features list`);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    mockFetch(json(null));
    expect(errorText(await call(db, {}))).toBe(`road_construction failed: ${SOURCE_NAME} sent no features list`);
    expect(errorText(await call(db, { longitude: -93 }))).toBe('give latitude and longitude together');
    expect((await call(db, { status: 'open' })).isError).toBe(true);
    expect((await call(db, { from: '12/01/2026' })).isError).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
