import { htmlToText } from './civicplus-bids.js';
import { agencyId, contentHash } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'civicplus-agendas';

export interface AgendaSite {
  baseUrl: string;
  agencyName: string;
  countyFips: string;
  cityName: string | null;
}

export const SITES: AgendaSite[] = [
  { baseUrl: 'https://www.washingtoncountymn.gov/', agencyName: 'Washington County', countyFips: '27163', cityName: null },
  { baseUrl: 'https://www.anokacountymn.gov/', agencyName: 'Anoka County', countyFips: '27003', cityName: null },
  { baseUrl: 'https://www.maplegrovemn.gov/', agencyName: 'City of Maple Grove', countyFips: '27053', cityName: 'Maple Grove' },
  { baseUrl: 'https://www.ci.stcloud.mn.us/', agencyName: 'City of St. Cloud', countyFips: '27145', cityName: 'St. Cloud' },
];

export interface AgendaRow {
  id: string;
  body: string;
  meetingDate: string;
  title: string | null;
  note: string | null;
  agendaHref: string;
  minutesHref: string | null;
}

export interface AgendaPage {
  rows: AgendaRow[];
  // `<body>|<year>` for each category's displayed year: only those rows can be judged gone.
  scopes: string[];
}

const COLUMNS = ['agency_id', 'body', 'meeting_date', 'title', 'agenda_url', 'minutes_url', 'county_fips', 'city_name'] as const;
type Meeting = Record<(typeof COLUMNS)[number], string | null>;

const provenance = 'source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at';
const UPSERT = recordUpsert(`INSERT INTO meetings (${provenance}, ${COLUMNS.join(', ')})
  VALUES (${Array(7 + COLUMNS.length)
    .fill('?')
    .join(', ')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, removed_at = NULL,
    changed_at = CASE WHEN meetings.content_hash = excluded.content_hash THEN meetings.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}`);
const REMOVE = `UPDATE meetings SET removed_at = ?5 WHERE source_id = ?1 AND removed_at IS NULL AND source_record_id LIKE ?2
  AND body || '|' || substr(meeting_date, 1, 4) IN (SELECT value FROM json_each(?3))
  AND source_record_id NOT IN (SELECT value FROM json_each(?4))`;

const oneLine = (html: string): string | null => htmlToText(html)?.replace(/\n/g, ' ') ?? null;
const hostOf = (site: AgendaSite): string => new URL(site.baseUrl).host;
export const pageUrl = (site: AgendaSite): string => `${site.baseUrl}AgendaCenter`;

function parseRow(html: string, body: string): AgendaRow {
  const file = /<h3 class="noMargin" id="_(\d{2})(\d{2})(\d{4})-(\d+)">([\s\S]*?)<\/h3>/.exec(html);
  const link = /<p>\s*<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(html);
  if (file === null || link === null) throw new Error(`${SOURCE_ID}: agenda row has an unknown layout: ${html.slice(0, 200)}`);
  const [, month, day, year, id, heading] = file;
  const note = heading.replace(/^[\s\S]*?<\/strong>/, '').replace(/&thinsp;|&mdash;/g, ' ');
  const minutes = /<td class="minutes"><a href="([^"]+)"/.exec(html);
  return {
    id,
    body,
    meetingDate: `${year}-${month}-${day}`,
    title: oneLine(link[2]),
    note: oneLine(note),
    agendaHref: link[1],
    minutesHref: minutes === null ? null : minutes[1],
  };
}

// Each category: its heading (an `h2`, or an `h3` under a group heading), its displayed year, then its table of rows.
// Null when the page is not an Agenda Center, so an error page removes nothing.
export function parseAgendaCenter(html: string): AgendaPage | null {
  if (!html.includes('id="moduleSearchHeader"')) return null;
  const rows: AgendaRow[] = [];
  const scopes: string[] = [];
  for (const heading of html.matchAll(/aria-controls="category-panel-(\d+)">([^<]*)<\/h[23]>/g)) {
    const catId = heading[1];
    const body = oneLine(heading[2]);
    const rest = html.slice(heading.index);
    const year = new RegExp(`<li class=current><button[^>]*onclick="changeYear\\((\\d{4}), ${catId},`).exec(rest);
    const table = new RegExp(`<table id="table${catId}">([\\s\\S]*?)</table>`).exec(rest);
    if (body === null || year === null || table === null)
      throw new Error(`${SOURCE_ID}: category ${catId} has no name, year list or table`);
    scopes.push(`${body}|${year[1]}`);
    for (const row of table[1].split(/<tr id="row[^"]*" class="catAgendaRow">/).slice(1)) rows.push(parseRow(row, body));
  }
  return { rows, scopes };
}

export function toMeeting(site: AgendaSite, row: AgendaRow): Meeting {
  return {
    agency_id: agencyId(site.agencyName),
    body: row.body,
    meeting_date: row.meetingDate,
    title: row.title,
    agenda_url: new URL(row.agendaHref, site.baseUrl).href,
    minutes_url: row.minutesHref === null ? null : new URL(row.minutesHref, site.baseUrl).href,
    county_fips: site.countyFips,
    city_name: site.cityName,
  };
}

// One page per site: upsert its rows, then mark removed the rows of each shown category and year that left the page.
async function ingestSite(context: IngestContext, site: AgendaSite): Promise<number> {
  const url = pageUrl(site);
  const response = await context.fetch(url);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${url} answered HTTP ${response.status}`);
  const page = parseAgendaCenter(await response.text());
  if (page === null) throw new Error(`${SOURCE_ID}: ${url} is not an Agenda Center page; refusing to mark its meetings removed`);
  const host = hostOf(site);
  const { now } = context;
  const seen = new Set<string>();
  const statements: D1PreparedStatement[] = [];
  for (const row of page.rows) {
    const recordId = `${host}/${row.id}`;
    seen.add(recordId);
    const meeting = toMeeting(site, row);
    const values = COLUMNS.map((column) => meeting[column]);
    // An amended agenda changes only the heading note, so the note is hashed too.
    const hash = await contentHash([...values, row.note]);
    statements.push(...upsertStatements(context.db, UPSERT, SOURCE_ID, recordId, now, null, hash, now, now, ...values));
  }
  statements.push(context.db.prepare(REMOVE).bind(SOURCE_ID, `${host}/%`, JSON.stringify(page.scopes), JSON.stringify([...seen]), now));
  const results = await context.db.batch<{ changed_at: string }>(statements);
  context.budget.queriesLeft -= 1;
  const upserted = results.slice(0, -1).filter((result) => result.results[0]?.changed_at === now).length;
  return upserted + results[results.length - 1].meta.changes;
}

// The cursor is the host of the next site to read when the budget runs out.
async function run(context: IngestContext): Promise<IngestResult> {
  const start = Math.max(
    0,
    SITES.findIndex((site) => hostOf(site) === context.cursor),
  );
  let rowsChanged = 0;
  for (const site of SITES.slice(start)) {
    if (!hasBudget(context.budget)) return { done: false, cursor: hostOf(site), rowsChanged };
    rowsChanged += await ingestSite(context, site);
  }
  return { done: true, cursor: null, rowsChanged };
}

export const civicplusAgendas: IngestSource = { id: SOURCE_ID, intervalHours: 24, run };
