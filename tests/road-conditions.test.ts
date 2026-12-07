import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EVENTS_URL } from '../src/tools/road-conditions.js';
import { LIVE_SOURCE_INFO } from '../src/tools/sources.js';
import { ANONYMOUS, callTool, type ToolResult } from './bid-rows.js';
import { createTestDb } from './d1.js';
import { json, LIVE_ENV, mockFetch } from './live.js';

const FIXTURE = JSON.parse(readFileSync(new URL('../fixtures/mndot-511.json', import.meta.url), 'utf8')) as {
  features: unknown[];
};
const BARE = { type: 'Feature', properties: { id: 'MNCARS-3' }, geometry: null };
const NO_ID = { type: 'Feature', properties: null, geometry: null };
const FEATURES = { features: [...FIXTURE.features, BARE, NO_ID] };

const ENV = LIVE_ENV;

const call = (db: D1Database, args: Record<string, unknown>, env: Record<string, string> = ENV) =>
  callTool(db, 'mndex_road_conditions', args, async () => null, ANONYMOUS, env);

function body(result: ToolResult) {
  const [content] = result.content as { type: string; text: string }[];
  return JSON.parse(content.text) as {
    events: Record<string, unknown>[];
    total: number;
    fetched_at: string;
    next_cursor: string | null;
  };
}

const ids = (result: ToolResult) => body(result).events.map((event) => event.id);

const errorText = (result: ToolResult) => (result.content as { text: string }[])[0].text;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('mndex_road_conditions', () => {
  it('lists active events most severe first, leaving out normal conditions, and maps their fields', async () => {
    const fetchMock = mockFetch(json(FEATURES));
    const result = await call(createTestDb(), {});
    expect(result.isError).toBeFalsy();
    expect(ids(result)).toEqual(['MNCARS-9000002', 'MNCARS-3']);
    expect(body(result).events[0]).toEqual({
      id: 'MNCARS-9000002',
      headline: 'Entrance Ramp Closed',
      title: 'I-999: Entrance ramp closed.',
      route: 'I-999',
      location: 'I-999 northbound: At Example Avenue.',
      description: 'On I-999 northbound at Example Avenue (Sampleton). Entrance ramp closed due to bridge work.',
      from_to: 'Example Avenue',
      priority: 2,
      verified: true,
      starts_at: new Date(1796600000000).toISOString(),
      ends_at: new Date(1797200000000).toISOString(),
      updated_at: new Date(1796640000000).toISOString(),
      latitude: 44.9,
      longitude: -93.3,
      source: {
        id: 'mndot-511',
        name: LIVE_SOURCE_INFO['mndot-511'].name,
        link: 'https://511mn.org/',
        as_of: new Date(1796640000000).toISOString(),
      },
    });
    expect(body(result).events[1]).toMatchObject({
      headline: null,
      title: null,
      route: null,
      description: null,
      priority: null,
      verified: false,
      starts_at: null,
      ends_at: null,
      updated_at: null,
      latitude: null,
      longitude: null,
      source: { as_of: body(result).fetched_at },
    });
    expect(body(result).total).toBe(2);
    expect(fetchMock).toHaveBeenCalledWith(
      EVENTS_URL,
      expect.objectContaining({ headers: expect.objectContaining({ 'User-Agent': ENV.SOURCE_USER_AGENT }) }),
    );
  });

  it('filters by route, words, a point and radius, and includes normal conditions on request', async () => {
    mockFetch(json(FEATURES));
    const db = createTestDb();
    expect(ids(await call(db, { include_normal: true }))).toEqual(['MNCARS-9000002', 'MNSEG-9000001', 'MNCARS-3']);
    expect(ids(await call(db, { route: 'i 999' }))).toEqual(['MNCARS-9000002']);
    expect(ids(await call(db, { route: 'MN 999' }))).toEqual([]);
    expect(ids(await call(db, { route: 'mn999', include_normal: true }))).toEqual(['MNSEG-9000001']);
    expect(ids(await call(db, { words: ' sampleton  BRIDGE ' }))).toEqual(['MNCARS-9000002']);
    expect(ids(await call(db, { words: 'sampleton snow' }))).toEqual([]);
    const near = await call(db, { latitude: 45.0, longitude: -93.1, radius_miles: 5, include_normal: true });
    expect(ids(near)).toEqual(['MNSEG-9000001']);
    expect(body(near).events[0].distance_miles).toBe(0);
    const wide = await call(db, { latitude: 45.0, longitude: -93.1, radius_miles: 20, include_normal: true });
    expect(body(wide).events.map((event) => [event.id, event.distance_miles])).toEqual([
      ['MNCARS-9000002', 12],
      ['MNSEG-9000001', 0],
    ]);
  });

  it('puts events with no priority last and breaks ties by id', async () => {
    const event = (id: string, priority?: number) => ({ type: 'Feature', properties: { id, priority }, geometry: null });
    mockFetch(json({ features: [event('MNCARS-5'), event('MNCARS-4'), event('MNCARS-6', 1)] }));
    expect(ids(await call(createTestDb(), {}))).toEqual(['MNCARS-6', 'MNCARS-4', 'MNCARS-5']);
  });

  it('pages with next_cursor', async () => {
    mockFetch(json(FEATURES));
    const db = createTestDb();
    const first = await call(db, { include_normal: true, limit: 2 });
    expect(ids(first)).toEqual(['MNCARS-9000002', 'MNSEG-9000001']);
    expect(body(first).next_cursor).toBe('2');
    const second = await call(db, { include_normal: true, limit: 2, cursor: body(first).next_cursor });
    expect(ids(second)).toEqual(['MNCARS-3']);
    expect(body(second).next_cursor).toBeNull();
  });

  it('answers a repeat query from live_cache for a minute, then fetches again', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-07T12:00:00Z') });
    const fetchMock = mockFetch(json(FEATURES));
    const db = createTestDb();
    const first = await call(db, { route: 'I-999' });
    expect(await call(db, { route: 'I 999' })).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await call(db, { route: 'I-999', limit: 5 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.setSystemTime(new Date('2026-12-07T12:01:01Z'));
    await call(db, { route: 'I-999' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('reports a source failure as a tool error, never an empty result, and caches nothing', async () => {
    const db = createTestDb();
    mockFetch(() => new Response('busy', { status: 503 }));
    expect(errorText(await call(db, {}))).toBe(`road_conditions failed: ${LIVE_SOURCE_INFO['mndot-511'].name} answered HTTP 503`);
    mockFetch(() => Promise.reject(new Error('timed out')));
    expect(errorText(await call(db, {}))).toBe(`road_conditions failed: ${LIVE_SOURCE_INFO['mndot-511'].name} did not answer: timed out`);
    mockFetch(() => new Response('<html>'));
    expect(errorText(await call(db, {}))).toBe(
      `road_conditions failed: ${LIVE_SOURCE_INFO['mndot-511'].name} sent a response that is not JSON`,
    );
    mockFetch(json({ type: 'FeatureCollection' }));
    expect(errorText(await call(db, {}))).toBe(`road_conditions failed: ${LIVE_SOURCE_INFO['mndot-511'].name} sent no features list`);
    mockFetch(json(null));
    expect(errorText(await call(db, {}))).toBe(`road_conditions failed: ${LIVE_SOURCE_INFO['mndot-511'].name} sent no features list`);
    const { results } = await db.prepare('SELECT key FROM live_cache').all();
    expect(results).toEqual([]);
  });

  it('refuses half a point, bad input and a missing User-Agent', async () => {
    const fetchMock = mockFetch(json(FEATURES));
    const db = createTestDb();
    expect(errorText(await call(db, { latitude: 45 }))).toBe('give latitude and longitude together');
    expect((await call(db, { latitude: 40, longitude: -93 })).isError).toBe(true);
    expect((await call(db, { cursor: 'page 2' })).isError).toBe(true);
    expect((await call(db, { county: 'Hennepin' })).isError).toBe(true);
    expect(errorText(await call(db, {}, {}))).toBe(
      'road_conditions failed: SOURCE_USER_AGENT is empty; set it in the MNdex 1Password item',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
