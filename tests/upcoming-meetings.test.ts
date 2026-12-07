import { describe, expect, it } from 'vitest';
import { SOURCE_INFO } from '../src/tools/sources.js';
import { callTool, failingDb, type ToolResult } from './bid-rows.js';
import { createTestDb } from './d1.js';

interface Meeting {
  id: string;
  source: string;
  date: string;
  body: string;
  title: string;
  chamber?: string;
  agenda?: string;
  county?: string;
  city?: string;
  detail?: string;
  removed?: boolean;
}

const MEETINGS: Meeting[] = [
  { id: 'past', source: 'civicplus-agendas', date: '2000-01-05', body: 'City Council', title: 'Old Council', city: 'Maple Grove' },
  {
    id: 'h_1',
    source: 'leg-schedule',
    date: '2099-02-03',
    body: 'Taxes',
    title: 'Taxes',
    chamber: 'house',
    agenda: 'Property tax bills',
    detail: 'https://example.test/h_1',
  },
  { id: 's_1', source: 'leg-schedule', date: '2099-02-03', body: 'Finance', title: 'Finance', chamber: 'senate' },
  {
    id: 'mg/9',
    source: 'civicplus-agendas',
    date: '2099-02-10',
    body: 'Planning Commission',
    title: 'Planning 100% Review',
    county: '27053',
    city: 'Maple Grove',
  },
  { id: 'gone', source: 'civicplus-agendas', date: '2099-02-11', body: 'Planning Commission', title: 'Cancelled', removed: true },
  {
    id: 'sr',
    source: 'state-register',
    date: '2099-03-01',
    body: 'Sample Board of Examples',
    title: 'Official Meeting Notice',
    agenda: 'The board will meet.',
  },
];

async function dbWith(meetings: Meeting[]): Promise<D1Database> {
  const db = createTestDb();
  for (const meeting of meetings) {
    const leg = meeting.source === 'leg-schedule';
    await db
      .prepare(
        `INSERT INTO meetings (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at,
          removed_at, agency_id, body, chamber, meeting_date, meeting_time_text, title, location, chair, agenda_text,
          agenda_url, minutes_url, detail_url, media_url, county_fips, city_name)
        VALUES (?1, ?2, '2099-01-01T06:00:00Z', ?3, 'hash', '2099-01-01T06:00:00Z', '2099-01-01T06:00:00Z', ?4, ?5, ?6, ?7,
          ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)`,
      )
      .bind(
        meeting.source,
        meeting.id,
        leg ? '2098-12-31' : null,
        meeting.removed ? '2099-01-02T06:00:00Z' : null,
        leg ? 'state-legislature' : 'agency',
        meeting.body,
        meeting.chamber ?? null,
        meeting.date,
        leg ? '10:30 AM' : null,
        meeting.title,
        leg ? 'Room 5' : null,
        leg ? 'Rep. Example' : null,
        meeting.agenda ?? null,
        leg ? null : `https://example.test/agenda/${meeting.id}`,
        meeting.source === 'civicplus-agendas' ? `https://example.test/minutes/${meeting.id}` : null,
        meeting.detail ?? null,
        leg ? 'https://example.test/media' : null,
        meeting.county ?? null,
        meeting.city ?? null,
      )
      .run();
  }
  const id = (await db.prepare(`SELECT id FROM meetings WHERE source_record_id = 'h_1'`).first<{ id: number }>())?.id;
  if (id === undefined) return db;
  for (const [bill, author] of [
    ['HF 12', 'Rep. One'],
    ['SF 7', null],
  ]) {
    await db
      .prepare(
        `INSERT INTO meeting_bills (source_id, meeting_id, bill, session_year, author, title, status_url) VALUES ('leg-schedule', ?, ?, 2099, ?, 'A bill', 'https://example.test/bill')`,
      )
      .bind(id, bill, author)
      .run();
  }
  return db;
}

const call = (db: D1Database, args: Record<string, unknown>) => callTool(db, 'mndex_upcoming_meetings', args);

function body(result: ToolResult) {
  const [content] = result.content as { type: string; text: string }[];
  return JSON.parse(content.text) as { meetings: Record<string, unknown>[]; next_cursor: string | null };
}

const titles = (result: ToolResult) => body(result).meetings.map((meeting) => meeting.title);

const errorText = (result: ToolResult) => (result.content as { text: string }[])[0].text;

describe('mndex_upcoming_meetings', () => {
  it('lists meetings from today onward, soonest first, leaving out past and removed ones', async () => {
    const result = await call(await dbWith(MEETINGS), {});
    expect(result.isError).toBeFalsy();
    expect(titles(result)).toEqual(['Taxes', 'Finance', 'Planning 100% Review', 'Official Meeting Notice']);
    expect(body(result).next_cursor).toBeNull();
  });

  it('gives each meeting its fields, bills and source', async () => {
    const [taxes, , planning] = body(await call(await dbWith(MEETINGS), {})).meetings;
    expect(taxes).toEqual({
      agency_id: 'state-legislature',
      body: 'Taxes',
      chamber: 'house',
      meeting_date: '2099-02-03',
      meeting_time: '10:30 AM',
      title: 'Taxes',
      location: 'Room 5',
      chair: 'Rep. Example',
      agenda_text: 'Property tax bills',
      agenda_url: null,
      minutes_url: null,
      media_url: 'https://example.test/media',
      county_fips: null,
      city_name: null,
      bills: [
        { bill: 'HF 12', session_year: 2099, author: 'Rep. One', title: 'A bill', status_url: 'https://example.test/bill' },
        { bill: 'SF 7', session_year: 2099, author: null, title: 'A bill', status_url: 'https://example.test/bill' },
      ],
      source: { id: 'leg-schedule', name: SOURCE_INFO['leg-schedule'].name, link: 'https://example.test/h_1', as_of: '2098-12-31' },
    });
    expect(planning).toMatchObject({
      bills: [],
      minutes_url: 'https://example.test/minutes/mg/9',
      source: { id: 'civicplus-agendas', link: 'https://example.test/agenda/mg/9', as_of: '2099-01-01T06:00:00Z' },
    });
  });

  it('filters by date window, body, keyword, chamber, county and city', async () => {
    const db = await dbWith(MEETINGS);
    expect(titles(await call(db, { from: '2000-01-01', to: '2000-12-31' }))).toEqual(['Old Council']);
    expect(titles(await call(db, { from: '2099-02-04', to: '2099-02-28' }))).toEqual(['Planning 100% Review']);
    expect(titles(await call(db, { body: 'planning' }))).toEqual(['Planning 100% Review']);
    expect(titles(await call(db, { keyword: 'property tax' }))).toEqual(['Taxes']);
    expect(titles(await call(db, { keyword: '100%' }))).toEqual(['Planning 100% Review']);
    expect(titles(await call(db, { keyword: 'meeting' }))).toEqual(['Official Meeting Notice']);
    expect(titles(await call(db, { chamber: 'senate' }))).toEqual(['Finance']);
    expect(titles(await call(db, { county_fips: '27053' }))).toEqual(['Planning 100% Review']);
    expect(titles(await call(db, { city: 'maple grove', from: '2000-01-01' }))).toEqual(['Old Council', 'Planning 100% Review']);
  });

  it('pages with next_cursor across meetings on the same day', async () => {
    const db = await dbWith(MEETINGS);
    const first = await call(db, { limit: 1 });
    expect(titles(first)).toEqual(['Taxes']);
    expect(body(first).next_cursor).toMatch(/^2099-02-03\|\d+$/);
    const second = await call(db, { limit: 2, cursor: body(first).next_cursor });
    expect(titles(second)).toEqual(['Finance', 'Planning 100% Review']);
    const third = await call(db, { limit: 2, cursor: body(second).next_cursor });
    expect(titles(third)).toEqual(['Official Meeting Notice']);
    expect(body(third).next_cursor).toBeNull();
  });

  it('refuses a bad cursor and bad input', async () => {
    const db = await dbWith([]);
    expect(errorText(await call(db, { cursor: 'page 2' }))).toBe('cursor is not a next_cursor from this tool');
    expect((await call(db, { from: 'tomorrow' })).isError).toBe(true);
    expect((await call(db, { chamber: 'council' })).isError).toBe(true);
    expect((await call(db, { limit: 0 })).isError).toBe(true);
  });

  it('reports a database error as a tool error', async () => {
    const result = await call(failingDb(new Error('D1 unavailable')), {});
    expect(result.isError).toBe(true);
    expect(errorText(result)).toBe('The database could not answer; try again shortly.');
  });
});
