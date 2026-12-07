import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import { errorMessage, errorResult, jsonResult, likePattern, Query } from './result.js';
import { sourceRef } from './sources.js';

export interface UpcomingMeetingsArgs {
  from?: string;
  to?: string;
  body?: string;
  keyword?: string;
  chamber?: 'house' | 'senate' | 'joint';
  county_fips?: string;
  city?: string;
  limit?: number;
  cursor?: string;
}

const DATE = '^\\d{4}-\\d{2}-\\d{2}$';

export const upcomingMeetingsInput = fromJsonSchema<UpcomingMeetingsArgs>({
  type: 'object',
  properties: {
    from: { type: 'string', pattern: DATE, description: 'First meeting date (YYYY-MM-DD); default today in Minnesota.' },
    to: { type: 'string', pattern: DATE, description: 'Last meeting date (YYYY-MM-DD); default none.' },
    body: {
      type: 'string',
      minLength: 2,
      maxLength: 200,
      description: 'Words in the board, committee or agency name, e.g. "Planning Commission" or "Taxes".',
    },
    keyword: { type: 'string', minLength: 2, maxLength: 200, description: 'Words in the meeting title or agenda text.' },
    chamber: { type: 'string', enum: ['house', 'senate', 'joint'], description: 'Legislative chamber; only legislative meetings.' },
    county_fips: { type: 'string', pattern: '^27\\d{3}$', description: 'Minnesota county FIPS code, e.g. 27163 for Washington.' },
    city: { type: 'string', minLength: 1, maxLength: 100, description: 'City government, e.g. "Maple Grove".' },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25, description: 'Meetings per page.' },
    cursor: { type: 'string', maxLength: 100, description: 'next_cursor from the previous page.' },
  },
  additionalProperties: false,
});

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

const minnesotaToday = (): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date());

function filters(args: UpcomingMeetingsArgs, today: string): Query | string {
  const query = new Query();
  query.add('meeting_date >= ?', args.from ?? today);
  if (args.to !== undefined) query.add('meeting_date <= ?', args.to);
  if (args.body !== undefined) query.add("body LIKE ? ESCAPE '\\'", likePattern(args.body));
  if (args.keyword !== undefined) {
    const pattern = likePattern(args.keyword);
    query.add("(title LIKE ? ESCAPE '\\' OR agenda_text LIKE ? ESCAPE '\\')", pattern, pattern);
  }
  if (args.chamber !== undefined) query.add('chamber = ?', args.chamber);
  if (args.county_fips !== undefined) query.add('county_fips = ?', args.county_fips);
  if (args.city !== undefined) query.add('city_name = ? COLLATE NOCASE', args.city);
  if (args.cursor !== undefined) {
    const match = CURSOR.exec(args.cursor);
    if (match === null) return 'cursor is not a next_cursor from this tool';
    query.add('(meeting_date, id) > (?, ?)', match[1], Number(match[2]));
  }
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

export async function upcomingMeetings(db: D1Database, args: UpcomingMeetingsArgs): Promise<CallToolResult> {
  const query = filters(args, minnesotaToday());
  if (typeof query === 'string') return errorResult(query);
  const limit = args.limit ?? 25;
  try {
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
    return jsonResult({
      meetings: page.map((row) =>
        toMeeting(
          row,
          bills.filter((bill) => bill.meeting_id === row.id),
        ),
      ),
      next_cursor: results.length > limit ? `${last.meeting_date}|${last.id}` : null,
    });
  } catch (error) {
    return errorResult(`upcoming_meetings failed: ${errorMessage(error)}`);
  }
}
