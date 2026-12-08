import { Query } from './result.js';
import { sourceRef } from './sources.js';

export const DATE = '^\\d{4}-\\d{2}-\\d{2}$';
const CURSOR = /^(\d{4}-\d{2}-\d{2})\|(\d+)$/;

interface MeetingRow {
  id: number;
  source_id: string;
  source_as_of: string | null;
  fetched_at: string;
  agency_id: string | null;
  body: string | null;
  chamber: string | null;
  meeting_date: string;
  meeting_time_text: string | null;
  title: string | null;
  location: string | null;
  chair: string | null;
  agenda_text: string | null;
  agenda_url: string | null;
  minutes_url: string | null;
  detail_url: string | null;
  media_url: string | null;
  county_fips: string | null;
  city_name: string | null;
}

interface BillRow {
  meeting_id: number;
  bill: string;
  session_year: number | null;
  author: string | null;
  title: string | null;
  status_url: string | null;
}

// A new meetings query, paged by (meeting_date, id) from the cursor; a string is the error for a bad cursor.
export function meetingQuery(cursor: string | undefined): Query | string {
  const query = new Query();
  if (cursor === undefined) return query;
  const match = CURSOR.exec(cursor);
  if (match === null) return 'cursor is not a next_cursor from this tool';
  query.add('(meeting_date, id) > (?, ?)', match[1], Number(match[2]));
  return query;
}

function toMeeting(row: MeetingRow, bills: BillRow[]) {
  return {
    agency_id: row.agency_id,
    body: row.body,
    chamber: row.chamber,
    meeting_date: row.meeting_date,
    meeting_time: row.meeting_time_text,
    title: row.title,
    location: row.location,
    chair: row.chair,
    agenda_text: row.agenda_text,
    agenda_url: row.agenda_url,
    minutes_url: row.minutes_url,
    media_url: row.media_url,
    county_fips: row.county_fips,
    city_name: row.city_name,
    bills: bills.map(({ meeting_id: _, ...bill }) => bill),
    source: sourceRef(row.source_id, row.detail_url ?? row.agenda_url, row.source_as_of ?? row.fetched_at),
  };
}

// One page of meetings, soonest first, each with the bills on its agenda.
export async function meetingPage(db: D1Database, query: Query, limit: number) {
  const { results } = await db
    .prepare(`SELECT * FROM meetings WHERE ${query.where.join(' AND ')} ORDER BY meeting_date, id LIMIT ?`)
    .bind(...query.values, limit + 1)
    .all<MeetingRow>();
  const page = results.slice(0, limit);
  const { results: bills } = await db
    .prepare(
      `SELECT meeting_id, bill, session_year, author, title, status_url FROM meeting_bills
        WHERE meeting_id IN (SELECT value FROM json_each(?)) ORDER BY id`,
    )
    .bind(JSON.stringify(page.map((row) => row.id)))
    .all<BillRow>();
  const last = page[page.length - 1];
  return {
    meetings: page.map((row) =>
      toMeeting(
        row,
        bills.filter((bill) => bill.meeting_id === row.id),
      ),
    ),
    next_cursor: results.length > limit ? `${last.meeting_date}|${last.id}` : null,
  };
}
