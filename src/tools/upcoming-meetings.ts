import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import { DATE, meetingPage, meetingQuery } from './meetings.js';
import { dateError, errorResult, failureResult, jsonResult, likePattern, type Query, samePlace } from './result.js';
import { sourceStatus, sourcesOf, whenEmpty } from './sources.js';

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

const minnesotaToday = (): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date());

function filters(args: UpcomingMeetingsArgs, today: string): Query | string {
  const badDate = dateError({ from: args.from, to: args.to });
  if (badDate !== null) return badDate;
  const query = meetingQuery(args.cursor);
  if (typeof query === 'string') return query;
  query.add('meeting_date >= ?', args.from ?? today);
  if (args.to !== undefined) query.add('meeting_date <= ?', args.to);
  if (args.body !== undefined) query.add("body LIKE ? ESCAPE '\\'", likePattern(args.body));
  if (args.keyword !== undefined) {
    const pattern = likePattern(args.keyword);
    query.add("(title LIKE ? ESCAPE '\\' OR agenda_text LIKE ? ESCAPE '\\')", pattern, pattern);
  }
  if (args.chamber !== undefined) query.add('chamber = ?', args.chamber);
  if (args.county_fips !== undefined) query.add('county_fips = ?', args.county_fips);
  if (args.city !== undefined) {
    const place = samePlace('city_name', 'city', args.city);
    if (typeof place === 'string') return place;
    query.add(...place);
  }
  return query;
}

export async function upcomingMeetings(db: D1Database, args: UpcomingMeetingsArgs): Promise<CallToolResult> {
  const query = filters(args, minnesotaToday());
  if (typeof query === 'string') return errorResult(query);
  try {
    const answer = await meetingPage(db, query, args.limit ?? 25);
    return jsonResult({ ...answer, ...(await sourceStatus(db, whenEmpty(answer.meetings, sourcesOf('meetings')))) });
  } catch (error) {
    return failureResult('upcoming_meetings', error);
  }
}
