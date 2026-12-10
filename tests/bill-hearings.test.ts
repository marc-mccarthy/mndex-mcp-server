import { describe, expect, it } from 'vitest';
import { SOURCE_INFO } from '../src/tools/sources.js';
import { callTool, failingDb, type ToolResult } from './bid-rows.js';
import { createTestDb } from './d1.js';

interface Hearing {
  id: string;
  date: string;
  committee: string;
  bills: [string, number][];
  removed?: boolean;
}

const HEARINGS: Hearing[] = [
  { id: 'h_3', date: '2099-03-02', committee: 'Taxes', bills: [['HF12', 2099]] },
  {
    id: 'h_1',
    date: '2099-02-03',
    committee: 'Commerce',
    bills: [
      ['HF12', 2099],
      ['HF13', 2099],
    ],
  },
  // Bill links name the two-year Legislature's first year, so a 2000 hearing stores 1999.
  { id: 'h_0', date: '2000-02-01', committee: 'Commerce', bills: [['HF12', 1999]] },
  { id: 's_1', date: '2099-02-04', committee: 'Finance', bills: [['SF12', 2099]] },
  { id: 'h_9', date: '2099-02-05', committee: 'Withdrawn', bills: [['HF12', 2099]], removed: true },
];

async function dbWith(hearings: Hearing[]): Promise<D1Database> {
  const db = createTestDb();
  for (const hearing of hearings) {
    const meeting = await db
      .prepare(
        `INSERT INTO meetings (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at,
          removed_at, agency_id, body, chamber, meeting_date, meeting_time_text, title, location, chair, detail_url)
        VALUES ('leg-schedule', ?1, '2099-01-01T06:00:00Z', '2098-12-31', 'hash', '2099-01-01T06:00:00Z',
          '2099-01-01T06:00:00Z', ?2, 'state-legislature', ?3, ?4, ?5, '1:00 PM', ?3, 'Room 5', 'Rep. Example', ?6)
        RETURNING id`,
      )
      .bind(
        hearing.id,
        hearing.removed ? '2099-01-02T06:00:00Z' : null,
        hearing.committee,
        hearing.id.startsWith('h') ? 'house' : 'senate',
        hearing.date,
        `https://example.test/${hearing.id}`,
      )
      .first<{ id: number }>();
    for (const [bill, year] of hearing.bills) {
      await db
        .prepare(
          `INSERT INTO meeting_bills (source_id, meeting_id, bill, session_year, author, title, status_url)
          VALUES ('leg-schedule', ?, ?, ?, 'Rep. One', 'A bill', NULL)`,
        )
        .bind(meeting?.id, bill, year)
        .run();
    }
  }
  return db;
}

const call = (db: D1Database, args: Record<string, unknown>) => callTool(db, 'mndex_bill_hearings', args);

function body(result: ToolResult) {
  const [content] = result.content as { type: string; text: string }[];
  return JSON.parse(content.text) as { meetings: Record<string, unknown>[]; next_cursor: string | null };
}

const dates = (result: ToolResult) => body(result).meetings.map((meeting) => meeting.meeting_date);

const errorText = (result: ToolResult) => (result.content as { text: string }[])[0].text;

describe('mndex_bill_hearings', () => {
  it('lists every hearing of a bill, earliest first, with the agenda bills, leaving out removed ones', async () => {
    const result = await call(await dbWith(HEARINGS), { bill: ' hf 0012 ' });
    expect(result.isError).toBeFalsy();
    expect(dates(result)).toEqual(['2000-02-01', '2099-02-03', '2099-03-02']);
    expect(body(result).meetings[1]).toMatchObject({
      body: 'Commerce',
      chamber: 'house',
      meeting_time: '1:00 PM',
      location: 'Room 5',
      chair: 'Rep. Example',
      bills: [
        { bill: 'HF12', session_year: 2099, author: 'Rep. One', title: 'A bill', status_url: null },
        { bill: 'HF13', session_year: 2099, author: 'Rep. One', title: 'A bill', status_url: null },
      ],
      source: { id: 'leg-schedule', name: SOURCE_INFO['leg-schedule'].name, link: 'https://example.test/h_1', as_of: '2098-12-31' },
    });
    expect(body(result).next_cursor).toBeNull();
  });

  it('filters by session year and start date, and tells House from Senate files', async () => {
    const db = await dbWith(HEARINGS);
    expect(dates(await call(db, { bill: 'HF12', session_year: 2000 }))).toEqual(['2000-02-01']);
    expect(dates(await call(db, { bill: 'HF12', session_year: 1999 }))).toEqual(['2000-02-01']);
    expect(dates(await call(db, { bill: 'HF12', from: '2099-02-04' }))).toEqual(['2099-03-02']);
    expect(dates(await call(db, { bill: 'SF12' }))).toEqual(['2099-02-04']);
    expect(dates(await call(db, { bill: 'SF99' }))).toEqual([]);
  });

  // Unknown whether a special session's links name an even year; either year of the Legislature finds either.
  it('finds a bill stored under either year of its two-year Legislature', async () => {
    const db = await dbWith([{ id: 'h_7', date: '2026-06-01', committee: 'Special', bills: [['HF5', 2026]] }]);
    expect(dates(await call(db, { bill: 'HF5', session_year: 2025 }))).toEqual(['2026-06-01']);
    expect(dates(await call(db, { bill: 'HF5', session_year: 2026 }))).toEqual(['2026-06-01']);
    expect(dates(await call(db, { bill: 'HF5', session_year: 2027 }))).toEqual([]);
  });

  it('pages with next_cursor', async () => {
    const db = await dbWith(HEARINGS);
    const first = await call(db, { bill: 'HF12', limit: 2 });
    expect(dates(first)).toEqual(['2000-02-01', '2099-02-03']);
    const second = await call(db, { bill: 'HF12', limit: 2, cursor: body(first).next_cursor });
    expect(dates(second)).toEqual(['2099-03-02']);
    expect(body(second).next_cursor).toBeNull();
  });

  it('refuses a bad cursor and bad input', async () => {
    const db = await dbWith([]);
    expect(errorText(await call(db, { bill: 'HF12', cursor: 'page 2' }))).toBe('cursor is not a next_cursor from this tool');
    expect((await call(db, { bill: 'HB12' })).isError).toBe(true);
    expect((await call(db, {})).isError).toBe(true);
    expect((await call(db, { bill: 'HF12', session_year: 1900 })).isError).toBe(true);
  });

  it('reports a database error as a tool error', async () => {
    const result = await call(failingDb(new Error('D1 unavailable')), { bill: 'HF12' });
    expect(result.isError).toBe(true);
    expect(errorText(result)).toBe('The database could not answer; try again shortly.');
  });
});
