import { htmlToText } from './civicplus-bids.js';
import { centralDate, contentHash } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';

export const SOURCE_ID = 'leg-schedule';
export const BASE_URL = 'https://www.leg.mn.gov/';
export const AGENCY_ID = 'state-legislature';
// Committees post agendas days ahead and amend them until the meeting, so each run re-reads today and the next 14 days.
export const DAYS_AHEAD = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

const COLUMNS = [
  'agency_id',
  'body',
  'chamber',
  'meeting_date',
  'meeting_time_text',
  'title',
  'location',
  'chair',
  'agenda_text',
  'detail_url',
  'media_url',
] as const;
type Meeting = Record<(typeof COLUMNS)[number], string | null>;

const provenance = 'source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at';
const UPSERT = `INSERT INTO meetings (${provenance}, ${COLUMNS.join(', ')})
  VALUES (${Array(7 + COLUMNS.length)
    .fill('?')
    .join(', ')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, removed_at = NULL,
    changed_at = CASE WHEN meetings.content_hash = excluded.content_hash THEN meetings.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}
  RETURNING changed_at`;
const CHANGED_MEETING = 'SELECT id FROM meetings WHERE source_id = ?1 AND source_record_id = ?2 AND changed_at = ?3';
const BILL_DELETE = `DELETE FROM meeting_bills WHERE meeting_id IN (${CHANGED_MEETING})`;
const BILL_INSERT = `INSERT INTO meeting_bills (source_id, meeting_id, bill, session_year, author, title, status_url)
  SELECT ?1, id, ?4, ?5, ?6, ?7, ?8 FROM (${CHANGED_MEETING})`;

export interface ListedMeeting {
  id: string;
  chamber: 'house' | 'senate' | 'joint';
  committee: string | null;
  time: string | null;
  canceled: boolean;
}

export interface MeetingBill {
  bill: string;
  sessionYear: number | null;
  author: string | null;
  title: string | null;
  statusUrl: string | null;
}

export interface MeetingDetail {
  time: string | null;
  location: string | null;
  chair: string | null;
  agenda: string | null;
  mediaUrl: string | null;
  permalink: string | null;
  bills: MeetingBill[];
}

const text = (html: string): string | null => htmlToText(html.replace(/<!--[\s\S]*?-->/g, ''));
const oneLine = (html: string): string | null => text(html)?.replace(/\n/g, ' ') ?? null;
const absolute = (href: string): string => new URL(href.replace(/&amp;/g, '&'), BASE_URL).href;

function chamberOf(id: string): ListedMeeting['chamber'] {
  if (id.startsWith('h_')) return 'house';
  if (id.startsWith('s_')) return 'senate';
  return 'joint';
}

// The day page: each `cal_item` card follows the time divider it falls under; the first cards of a day may have none.
// Null when the page has no calendar anchor, which even a day with no meetings has, so an error page removes nothing.
export function parseDay(html: string): ListedMeeting[] | null {
  if (!html.includes('id="calendar_anchor"')) return null;
  const meetings: ListedMeeting[] = [];
  let time: string | null = null;
  const pattern = /<div class='time_divider[^']*'>([^<]*)<\/div>|<div class='[^']*\bcal_item\b[^']*' id='([^']+)'>([\s\S]*?)<\/div>/g;
  for (const match of html.matchAll(pattern)) {
    if (match[2] === undefined) {
      time = oneLine(match[1]);
      continue;
    }
    const committee = /<h3>([\s\S]*?)<\/h3>/.exec(match[3]);
    if (committee === null) continue;
    meetings.push({
      id: match[2],
      chamber: chamberOf(match[2]),
      committee: oneLine(committee[1]),
      time,
      canceled: /class='text-danger'>\s*Canceled\s*</i.test(match[3]),
    });
  }
  return meetings;
}

const labelled = (html: string, label: string): string | null => {
  const match = new RegExp(`<b>${label}:\\s*</b>([\\s\\S]*?)<br`, 'i').exec(html);
  return match === null ? null : oneLine(match[1]);
};

// A bill row: number link, author and title columns; its status link sits in the `bill_details` list after the row.
const BILL_ROW =
  /<div class='col-md-2 cal_open_bill '><a href='([^']+)'\s*>([^<]+)<\/a>[\s\S]*?<div class='col-md-2 cal_open_bill '>([\s\S]*?)<\/div>[\s\S]*?<div class='col-md-8 cal_open_bill '>([\s\S]*?)<\/div>/;

function parseBills(html: string): MeetingBill[] {
  return html
    .split(/<div class='border rounded[^']*'>/)
    .slice(1)
    .flatMap((block) => {
      const row = BILL_ROW.exec(block);
      if (row === null) return [];
      const sessionYear = /[?&]session_year=(\d{4})/.exec(row[1]);
      const status = /<a href='(https?:\/\/www\.revisor\.mn\.gov\/bills\/bill\.php[^']*)'/.exec(block);
      return [
        {
          bill: row[2].trim(),
          sessionYear: sessionYear === null ? null : Number(sessionYear[1]),
          author: oneLine(row[3]),
          title: oneLine(row[4]),
          statusUrl: status === null ? null : absolute(status[1]),
        },
      ];
    });
}

// The `cal_details` fragment: header time, location, chair, free-text agenda, the bills block, media and permalink.
export function parseDetail(html: string): MeetingDetail {
  // House committees head the agenda with an h4; joint commissions write a bold "Agenda:".
  const agenda =
    /(?:<h4[^>]*>Agenda:<\/h4>|<b>Agenda:\s*<\/b>)([\s\S]*?)(?:<h4>Bills Added<\/h4>|<div class='cal_house_docs'>|<hr\s*\/?>|$)/i.exec(
      html,
    );
  const media = /<a href='(https?:\/\/www\.lrl\.mn\.gov\/media\/[^']+)'/.exec(html);
  const permalink = /<a href='(cal\?type=single[^']+)'/.exec(html);
  const time = /<span class='float-right'>[^<]*<\/span><b>([^<]+)<\/b>/.exec(html);
  return {
    time: time === null ? null : oneLine(time[1]),
    location: labelled(html, 'Location') ?? labelled(html, 'Room'),
    chair: labelled(html, 'Chair'),
    agenda: agenda === null ? null : text(agenda[1]),
    mediaUrl: media === null ? null : absolute(media[1]),
    permalink: permalink === null ? null : absolute(permalink[1]),
    bills: parseBills(html),
  };
}

// `2026-03-17` as the `3/17/2026` the calendar takes.
export function calendarDay(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  return `${month}/${day}/${year}`;
}

export const dayUrl = (date: string): string => `${BASE_URL}cal?d1=${calendarDay(date)}`;
export const detailUrl = (id: string, date: string): string =>
  `${BASE_URL}cal_details?id=${encodeURIComponent(id)}&type=day&d1=${calendarDay(date)}&d2=&format=&guid=`;

export function toMeeting(date: string, listed: ListedMeeting, detail: MeetingDetail): Meeting {
  return {
    agency_id: AGENCY_ID,
    body: listed.committee,
    chamber: listed.chamber,
    meeting_date: date,
    meeting_time_text: detail.time ?? listed.time,
    title: listed.committee,
    location: detail.location,
    chair: detail.chair,
    agenda_text: detail.agenda,
    detail_url: detail.permalink ?? `${BASE_URL}cal?type=single&mtgid=${encodeURIComponent(listed.id)}&d1=${calendarDay(date)}`,
    media_url: detail.mediaUrl,
  };
}

async function fetchText(context: IngestContext, url: string): Promise<string> {
  const response = await context.fetch(url);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${url} answered HTTP ${response.status}`);
  return response.text();
}

// A meeting dropped from its day, or shown as canceled, leaves normal queries.
async function markRemoved(context: IngestContext, date: string, keep: string[]): Promise<number> {
  const result = await context.db
    .prepare(`UPDATE meetings SET removed_at = ?4 WHERE source_id = ?1 AND meeting_date = ?2 AND removed_at IS NULL
      AND source_record_id NOT IN (SELECT value FROM json_each(?3))`)
    .bind(SOURCE_ID, date, JSON.stringify(keep), context.now)
    .run();
  context.budget.queriesLeft -= 1;
  return result.meta.changes;
}

// Runs in the upsert's batch, so a meeting's new hash and its bills commit together; only a meeting changed now is touched.
function billStatements(context: IngestContext, recordId: string, bills: MeetingBill[]): D1PreparedStatement[] {
  return [
    context.db.prepare(BILL_DELETE).bind(SOURCE_ID, recordId, context.now),
    ...bills.map((bill) =>
      context.db
        .prepare(BILL_INSERT)
        .bind(SOURCE_ID, recordId, context.now, bill.bill, bill.sessionYear, bill.author, bill.title, bill.statusUrl),
    ),
  ];
}

async function ingestDay(context: IngestContext, date: string): Promise<number> {
  const url = dayUrl(date);
  const day = parseDay(await fetchText(context, url));
  if (day === null) throw new Error(`${SOURCE_ID}: ${url} is not a calendar page; refusing to mark the day's meetings removed`);
  const listed = day.filter((meeting) => !meeting.canceled);
  let rowsChanged = await markRemoved(
    context,
    date,
    listed.map((meeting) => meeting.id),
  );
  if (listed.length === 0) return rowsChanged;
  const statements: D1PreparedStatement[] = [];
  const upsertIndexes: number[] = [];
  for (const meeting of listed) {
    const detail = parseDetail(await fetchText(context, detailUrl(meeting.id, date)));
    const row = toMeeting(date, meeting, detail);
    const values = COLUMNS.map((column) => row[column]);
    const hash = await contentHash([...values, detail.bills]);
    const now = context.now;
    upsertIndexes.push(statements.length);
    statements.push(context.db.prepare(UPSERT).bind(SOURCE_ID, meeting.id, now, null, hash, now, now, ...values));
    statements.push(...billStatements(context, meeting.id, detail.bills));
  }
  const results = await context.db.batch<{ changed_at: string }>(statements);
  context.budget.queriesLeft -= 1;
  rowsChanged += upsertIndexes.filter((index) => results[index].results[0].changed_at === context.now).length;
  return rowsChanged;
}

const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

// One day page per step, today through DAYS_AHEAD; the cursor is the next day to read when the budget runs out.
async function run(context: IngestContext): Promise<IngestResult> {
  const today = centralDate(new Date(context.now));
  const last = addDays(today, DAYS_AHEAD);
  let date = context.cursor !== null && context.cursor >= today && context.cursor <= last ? context.cursor : today;
  let rowsChanged = 0;
  while (date <= last) {
    if (!hasBudget(context.budget)) return { done: false, cursor: date, rowsChanged };
    rowsChanged += await ingestDay(context, date);
    date = addDays(date, 1);
  }
  return { done: true, cursor: null, rowsChanged };
}

export const legSchedule: IngestSource = { id: SOURCE_ID, intervalHours: 24, run };
