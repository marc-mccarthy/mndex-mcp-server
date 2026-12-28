import { agencyId, centralDate, contentHash } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'legistar-meetings';
export const API = 'https://webapi.legistar.com/v1';

export interface LegistarClient {
  client: string;
  agencyName: string;
  countyFips: string;
  cityName: string | null;
}

// Hennepin and Ramsey counties also run Legistar, but their API answers 403 (docs/sources/legistar-meetings.md).
export const CLIENTS: LegistarClient[] = [
  { client: 'stpaul', agencyName: 'City of Saint Paul', countyFips: '27123', cityName: 'Saint Paul' },
  { client: 'dakota', agencyName: 'Dakota County', countyFips: '27037', cityName: null },
];

// The fields of a Legistar event this loader reads.
export interface LegistarEvent {
  EventId: number;
  EventLastModifiedUtc: string | null;
  EventBodyName: string | null;
  EventDate: string | null;
  EventTime: string | null;
  EventLocation: string | null;
  EventAgendaFile: string | null;
  EventMinutesFile: string | null;
  EventComment: string | null;
  EventVideoPath: string | null;
  EventInSiteURL: string | null;
}

const BACK_DAYS = 30;
const FIRST_LOAD_BACK_DAYS = 365;
const AHEAD_DAYS = 180;
// An event query returns at most 1,000 events; a window that fills it could be missing events.
const PAGE_LIMIT = 1000;
const CHUNK_ROWS = 50;

const COLUMNS = [
  'agency_id',
  'body',
  'meeting_date',
  'meeting_time_text',
  'title',
  'location',
  'agenda_url',
  'minutes_url',
  'detail_url',
  'media_url',
  'county_fips',
  'city_name',
] as const;
export type Meeting = Record<(typeof COLUMNS)[number], string | null>;

const provenance = 'source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at';
const UPSERT = recordUpsert(`INSERT INTO meetings (${provenance}, ${COLUMNS.join(', ')})
  VALUES (${Array(7 + COLUMNS.length)
    .fill('?')
    .join(', ')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at,
    source_as_of = excluded.source_as_of, removed_at = NULL,
    changed_at = CASE WHEN meetings.content_hash = excluded.content_hash THEN meetings.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}`);
// Only events inside the window just read can be judged gone.
const REMOVE = `UPDATE meetings SET removed_at = ?6 WHERE source_id = ?1 AND removed_at IS NULL AND source_record_id LIKE ?2
  AND meeting_date >= ?3 AND meeting_date < ?4 AND source_record_id NOT IN (SELECT value FROM json_each(?5))`;

const text = (value: string | null | undefined): string | null => {
  const trimmed = value?.replace(/\s+/g, ' ').trim() ?? '';
  return trimmed === '' ? null : trimmed;
};

// Legistar's UTC timestamps carry no zone ("2026-12-08T14:29:41.867"); stored timestamps end in Z.
const utc = (value: string | null): string | null => {
  const stamp = text(value);
  return stamp === null || /(Z|[+-]\d{2}:\d{2})$/.test(stamp) ? stamp : `${stamp}Z`;
};

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export function eventsUrl(client: string, from: string, to: string): string {
  const query = new URLSearchParams({
    $filter: `EventDate ge datetime'${from}' and EventDate lt datetime'${to}'`,
    $orderby: 'EventDate,EventId',
  });
  return `${API}/${client}/events?${query}`;
}

export function toMeeting(client: LegistarClient, event: LegistarEvent): Meeting {
  const date = text(event.EventDate)?.slice(0, 10) ?? null;
  const body = text(event.EventBodyName);
  if (date === null || !/^\d{4}-\d{2}-\d{2}$/.test(date) || body === null)
    throw new Error(`${SOURCE_ID}: ${client.client} event ${event.EventId} has no date or body`);
  return {
    agency_id: agencyId(client.agencyName),
    body,
    meeting_date: date,
    meeting_time_text: text(event.EventTime),
    // "CANCELED", "BUDGET AND LEVY PUBLIC HEARING": the only words Legistar gives a meeting beyond its body.
    title: text(event.EventComment),
    location: text(event.EventLocation),
    agenda_url: text(event.EventAgendaFile),
    minutes_url: text(event.EventMinutesFile),
    detail_url: text(event.EventInSiteURL),
    media_url: text(event.EventVideoPath),
    county_fips: client.countyFips,
    city_name: client.cityName,
  };
}

async function readEvents(context: IngestContext, client: LegistarClient, from: string, to: string): Promise<LegistarEvent[]> {
  const url = eventsUrl(client.client, from, to);
  const response = await context.fetch(url);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${url} answered HTTP ${response.status}`);
  const events: unknown = await response.json();
  if (!Array.isArray(events)) throw new Error(`${SOURCE_ID}: ${url} did not answer a list of events`);
  if (events.length >= PAGE_LIMIT) throw new Error(`${SOURCE_ID}: ${url} answered ${events.length} events, the API's limit`);
  // Both clients meet weekly, so an empty 210-day window means a bad reply, not a cleared calendar.
  if (events.length === 0) throw new Error(`${SOURCE_ID}: ${url} answered no events; refusing to mark the window's meetings removed`);
  return events as LegistarEvent[];
}

// One client's window: upsert every event in it, then mark removed the stored ones of that window it no longer lists.
async function ingestClient(context: IngestContext, client: LegistarClient): Promise<number> {
  const today = centralDate(new Date(context.now));
  const from = addDays(today, -(context.firstLoad ? FIRST_LOAD_BACK_DAYS : BACK_DAYS));
  const to = addDays(today, AHEAD_DAYS);
  const events = await readEvents(context, client, from, to);
  const { db, now } = context;
  const statements: D1PreparedStatement[][] = [];
  const seen: string[] = [];
  for (const event of events) {
    const recordId = `${client.client}/${event.EventId}`;
    seen.push(recordId);
    const meeting = toMeeting(client, event);
    const values = COLUMNS.map((column) => meeting[column]);
    const hash = await contentHash(values);
    statements.push(upsertStatements(db, UPSERT, SOURCE_ID, recordId, now, utc(event.EventLastModifiedUtc), hash, now, now, ...values));
  }
  let rowsChanged = 0;
  for (let start = 0; start < statements.length; start += CHUNK_ROWS) {
    const results = await db.batch<{ changed_at: string }>(statements.slice(start, start + CHUNK_ROWS).flat());
    context.budget.queriesLeft -= 1;
    rowsChanged += results.filter((result) => result.results[0]?.changed_at === now).length;
  }
  const removed = await db.prepare(REMOVE).bind(SOURCE_ID, `${client.client}/%`, from, to, JSON.stringify(seen), now).run();
  context.budget.queriesLeft -= 1;
  return rowsChanged + removed.meta.changes;
}

// The cursor is the client to read next when the budget runs out; each client is one small request.
async function run(context: IngestContext): Promise<IngestResult> {
  const start = Math.max(
    0,
    CLIENTS.findIndex((client) => client.client === context.cursor),
  );
  let rowsChanged = 0;
  for (const client of CLIENTS.slice(start)) {
    if (!hasBudget(context.budget)) return { done: false, cursor: client.client, rowsChanged };
    rowsChanged += await ingestClient(context, client);
  }
  return { done: true, cursor: null, rowsChanged };
}

export const legistarMeetings: IngestSource = { id: SOURCE_ID, intervalHours: 24, run };
