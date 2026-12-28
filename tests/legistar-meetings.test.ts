import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import {
  addDays,
  CLIENTS,
  eventsUrl,
  type LegistarEvent,
  legistarMeetings,
  SOURCE_ID,
  toMeeting,
} from '../src/ingest/legistar-meetings.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

const FIXTURE: Record<string, LegistarEvent[]> = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'legistar-meetings.json'), 'utf8'),
);
const sample = (name: string): LegistarEvent[] =>
  JSON.parse(readFileSync(join(import.meta.dirname, '..', 'samples', 'legistar-meetings', name), 'utf8'));
const NOW = '2099-01-05T15:00:00Z';
const LATER = '2099-01-06T15:00:00Z';
const [STPAUL, DAKOTA] = CLIENTS;

function fakeApi() {
  const state = {
    events: { stpaul: [...FIXTURE.stpaul], dakota: [...FIXTURE.dakota] } as Record<string, LegistarEvent[]>,
    status: 200,
    requests: [] as string[],
  };
  const fetch: SourceFetch = async (url) => {
    state.requests.push(url);
    if (state.status !== 200) return new Response('error', { status: state.status });
    const client = /\/v1\/([a-z]+)\/events\?/.exec(url)?.[1] ?? '';
    return Response.json(state.events[client] ?? []);
  };
  return Object.assign(state, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, now: string, extra: Partial<IngestContext> = {}): IngestContext {
  return { db, fetch, now, cursor: null, firstLoad: false, budget: { deadline: Date.now() + 60_000, queriesLeft: 900 }, ...extra };
}

function batchSpy(db: D1Database, rowless = false) {
  const sizes: number[] = [];
  const batch = async (statements: D1PreparedStatement[]) => {
    sizes.push(statements.length);
    const results = await db.batch(statements);
    return rowless ? results.map((result) => ({ ...result, results: [] })) : results;
  };
  return { sizes, db: { prepare: (sql: string) => db.prepare(sql), batch } as unknown as D1Database };
}

const stpaulEvents = (count: number): LegistarEvent[] =>
  Array.from({ length: count }, (_, n) => ({ ...FIXTURE.stpaul[0], EventId: 10_000 + n }));

async function meetings(db: D1Database) {
  const { results } = await db.prepare('SELECT * FROM meetings ORDER BY source_record_id').all<Record<string, string | null>>();
  return results;
}

describe('legistar-meetings mapping', () => {
  // samples/legistar-meetings/: real events from 2026-12-10.
  it('maps a real Saint Paul and Dakota County event to a meeting', () => {
    const [hearings] = sample('stpaul-events.json');
    expect(toMeeting(STPAUL, hearings)).toEqual({
      agency_id: 'city-saint-paul',
      body: 'Legislative Hearings',
      meeting_date: '2026-12-01',
      meeting_time_text: '1:30 PM',
      title: null,
      location: 'Room 330 City Hall & Court House/Remote',
      agenda_url: 'https://legistar1.granicus.com/StPaul/meetings/2026/12/7839_A_Legislative_Hearings_26-12-01_ADA_Meeting_Agenda.pdf',
      minutes_url: 'https://legistar1.granicus.com/StPaul/meetings/2026/12/7839_M_Legislative_Hearings_26-12-01_Minutes_-_Final.pdf',
      detail_url: 'https://stpaul.legistar.com/MeetingDetail.aspx?LEGID=7839&GID=125&G=EDAB5C5F-1041-4DF4-A894-59E957785E36',
      media_url: null,
      county_fips: '27123',
      city_name: 'Saint Paul',
    });
    const dakota = sample('dakota-events.json');
    expect(toMeeting(DAKOTA, dakota[1])).toMatchObject({
      agency_id: 'county-dakota',
      body: 'Community Services Committee of the Whole',
      title: 'CANCELED',
      county_fips: '27037',
      city_name: null,
    });
    expect(toMeeting(DAKOTA, dakota[2]).title).toBe('BUDGET AND LEVY PUBLIC HEARING');
  });

  it('collapses each run of whitespace to one space', () => {
    const [event] = FIXTURE.stpaul;
    expect(toMeeting(STPAUL, { ...event, EventBodyName: ' City  \n\t Council ', EventTime: '3:30  PM' })).toMatchObject({
      body: 'City Council',
      meeting_time_text: '3:30 PM',
    });
  });

  it('refuses an event with no date or body', () => {
    const [event] = FIXTURE.stpaul;
    expect(() => toMeeting(STPAUL, { ...event, EventDate: null })).toThrow(`${SOURCE_ID}: stpaul event 9001 has no date or body`);
    expect(() => toMeeting(STPAUL, { ...event, EventBodyName: ' ' })).toThrow('has no date or body');
    expect(() => toMeeting(STPAUL, { ...event, EventDate: 'soon' })).toThrow('has no date or body');
  });

  it('asks for one window of events by date, in date order', () => {
    expect(eventsUrl('stpaul', '2098-12-06', '2099-07-04')).toBe(
      'https://webapi.legistar.com/v1/stpaul/events?%24filter=EventDate+ge+datetime%272098-12-06%27+and+EventDate+lt+datetime%272099-07-04%27&%24orderby=EventDate%2CEventId',
    );
    expect(addDays('2099-01-05', -30)).toBe('2098-12-06');
  });
});

describe('legistar-meetings', () => {
  it('runs daily', () => {
    expect(legistarMeetings).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
  });

  it('stores both clients, then changes nothing on a rerun', async () => {
    const db = createTestDb();
    const api = fakeApi();
    expect(await legistarMeetings.run(context(db, api.fetch, NOW))).toEqual({ done: true, cursor: null, rowsChanged: 4 });
    expect(api.requests).toEqual([eventsUrl('stpaul', '2098-12-06', '2099-07-04'), eventsUrl('dakota', '2098-12-06', '2099-07-04')]);
    const rows = await meetings(db);
    expect(rows.map((row) => row.source_record_id)).toEqual(['dakota/801', 'dakota/802', 'stpaul/9001', 'stpaul/9002']);
    expect(rows[2]).toMatchObject({
      source_id: SOURCE_ID,
      source_as_of: '2099-01-02T15:00:00.123Z',
      agency_id: 'city-saint-paul',
      body: 'City Council',
      meeting_date: '2099-01-07',
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
    });
    expect(await legistarMeetings.run(context(db, api.fetch, LATER))).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect((await meetings(db))[2]).toMatchObject({ fetched_at: LATER, changed_at: NOW });
  });

  it('keeps a stamp that ends in Z or a full offset, and marks any other stamp UTC', async () => {
    const db = createTestDb();
    const api = fakeApi();
    const stamps = [
      null,
      '2099-01-02T15:00:00+05:00',
      '2099-01-02T15:00:00-06:00',
      '2099-01-02T15:00:00+5:00',
      '2099-01-02T15:00:00+05:0',
      '2099-01-02T15:00:00-06:00:00',
    ];
    api.events.stpaul = stamps.map((stamp, n) => ({ ...FIXTURE.stpaul[0], EventId: n, EventLastModifiedUtc: stamp }));
    await legistarMeetings.run(context(db, api.fetch, NOW));
    const rows = (await meetings(db)).filter((row) => row.source_record_id?.startsWith('stpaul/'));
    expect(rows.map((row) => row.source_as_of)).toEqual([
      null,
      '2099-01-02T15:00:00+05:00',
      '2099-01-02T15:00:00-06:00',
      '2099-01-02T15:00:00+5:00Z',
      '2099-01-02T15:00:00+05:0Z',
      '2099-01-02T15:00:00-06:00:00Z',
    ]);
  });

  it('writes events in batches of 50 and spends one query per batch', async () => {
    const api = fakeApi();
    api.events.stpaul = stpaulEvents(50);
    const exact = batchSpy(createTestDb());
    const ctx = context(exact.db, api.fetch, NOW);
    expect(await legistarMeetings.run(ctx)).toEqual({ done: true, cursor: null, rowsChanged: 52 });
    expect(exact.sizes).toEqual([100, 4]);
    expect(ctx.budget.queriesLeft).toBe(896);
    api.events.stpaul = stpaulEvents(51);
    const over = batchSpy(createTestDb());
    expect(await legistarMeetings.run(context(over.db, api.fetch, NOW))).toEqual({ done: true, cursor: null, rowsChanged: 53 });
    expect(over.sizes).toEqual([100, 2, 4]);
  });

  it('counts a batch result with no rows as unchanged', async () => {
    const rowless = batchSpy(createTestDb(), true);
    expect(await legistarMeetings.run(context(rowless.db, fakeApi().fetch, NOW))).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(rowless.sizes).toEqual([4, 4]);
  });

  it('reads a year back on the first load', async () => {
    const api = fakeApi();
    await legistarMeetings.run(context(createTestDb(), api.fetch, NOW, { firstLoad: true }));
    expect(api.requests[0]).toBe(eventsUrl('stpaul', '2098-01-05', '2099-07-04'));
  });

  it('records added minutes as a change, and marks an event gone from its window removed, then restores it', async () => {
    const db = createTestDb();
    const api = fakeApi();
    await legistarMeetings.run(context(db, api.fetch, NOW));
    api.events.stpaul[0] = {
      ...api.events.stpaul[0],
      EventMinutesFile: 'https://legistar.example.com/meetings/minutes.pdf',
      EventLastModifiedUtc: '2099-01-05T10:00:00Z',
    };
    const dropped = api.events.dakota.pop();
    expect(await legistarMeetings.run(context(db, api.fetch, LATER))).toEqual({ done: true, cursor: null, rowsChanged: 2 });
    const rows = await meetings(db);
    expect(rows.find((row) => row.source_record_id === 'stpaul/9001')).toMatchObject({
      changed_at: LATER,
      source_as_of: '2099-01-05T10:00:00Z',
    });
    expect(rows.find((row) => row.source_record_id === 'dakota/802')).toMatchObject({ removed_at: LATER });
    api.events.dakota.push(dropped as LegistarEvent);
    await legistarMeetings.run(context(db, api.fetch, '2099-01-07T15:00:00Z'));
    expect((await meetings(db)).find((row) => row.source_record_id === 'dakota/802')).toMatchObject({ removed_at: null });
  });

  it('keeps stored meetings outside the window it read', async () => {
    const db = createTestDb();
    const api = fakeApi();
    await legistarMeetings.run(context(db, api.fetch, NOW));
    const later = (event: LegistarEvent): LegistarEvent => ({ ...event, EventId: event.EventId + 100, EventDate: '2099-09-02T00:00:00' });
    api.events = { stpaul: [later(FIXTURE.stpaul[0])], dakota: [later(FIXTURE.dakota[0])] };
    await legistarMeetings.run(context(db, api.fetch, '2099-09-01T15:00:00Z'));
    expect((await meetings(db)).every((row) => row.removed_at === null)).toBe(true);
  });

  it('fails on an HTTP error, a reply that is not a list, or a full page, and removes nothing', async () => {
    const db = createTestDb();
    const api = fakeApi();
    await legistarMeetings.run(context(db, api.fetch, NOW));
    api.status = 503;
    await expect(legistarMeetings.run(context(db, api.fetch, LATER))).rejects.toThrow(
      `${SOURCE_ID}: ${eventsUrl('stpaul', '2098-12-07', '2099-07-05')} answered HTTP 503`,
    );
    const notList: SourceFetch = async () => Response.json({ Message: 'error' });
    await expect(legistarMeetings.run(context(db, notList, LATER))).rejects.toThrow('did not answer a list of events');
    const full: SourceFetch = async () => Response.json(Array.from({ length: 1000 }, (_, n) => ({ ...FIXTURE.stpaul[0], EventId: n })));
    await expect(legistarMeetings.run(context(db, full, LATER))).rejects.toThrow("answered 1000 events, the API's limit");
    expect((await meetings(db)).every((row) => row.removed_at === null)).toBe(true);
  });

  // An empty list for a 210-day window of a weekly council is never real; removing on it would hide every meeting.
  it('refuses an empty reply and removes nothing', async () => {
    const db = createTestDb();
    const api = fakeApi();
    await legistarMeetings.run(context(db, api.fetch, NOW));
    api.events.stpaul = [];
    await expect(legistarMeetings.run(context(db, api.fetch, LATER))).rejects.toThrow(
      `${SOURCE_ID}: ${eventsUrl('stpaul', '2098-12-07', '2099-07-05')} answered no events; refusing to mark the window's meetings removed`,
    );
    expect((await meetings(db)).every((row) => row.removed_at === null)).toBe(true);
  });

  it('pauses before a client when the budget is spent and resumes there', async () => {
    const db = createTestDb();
    const api = fakeApi();
    const paused = await legistarMeetings.run(context(db, api.fetch, NOW, { budget: { deadline: Date.now() + 60_000, queriesLeft: 2 } }));
    expect(paused).toEqual({ done: false, cursor: 'dakota', rowsChanged: 2 });
    api.requests.length = 0;
    expect(await legistarMeetings.run(context(db, api.fetch, NOW, { cursor: paused.cursor }))).toEqual({
      done: true,
      cursor: null,
      rowsChanged: 2,
    });
    expect(api.requests).toEqual([eventsUrl('dakota', '2098-12-06', '2099-07-04')]);
  });
});
