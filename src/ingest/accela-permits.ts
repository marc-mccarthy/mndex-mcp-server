import { withCookieJar } from './cookie-jar.js';
import type { SourceFetch } from './fetch.js';
import { centralDate, contentHash, isBusinessName, normalizeAddress, normalizeName, usDateToIso } from './normalize.js';
import { countRead, skip } from './skips.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

// One Accela Citizen Access module (`Building`, `Licenses`) of an agency: its base URL
// (`https://aca-prod.accela.com/<AGENCY>`) and the city it covers.
export interface AccelaSearchSite {
  id: string;
  acaUrl: string;
  module: string;
  agencyId: string;
  city: string;
  countyFips: string;
  firstOpenedDate: string;
  // The grid has no Date column, so a record's opened date is unknown (Roseville's license grid).
  noDateColumn?: true;
}

export interface AccelaSite extends AccelaSearchSite {
  // A Parcel Number of exactly this many digits is the county PIN that state_pin is built from.
  pinDigits: number;
}

// The search's date fields filter by the date a record was opened; a week keeps each search to a few grid pages.
export const WINDOW_DAYS = 7;
export const RECENT_DAYS = 30;
export const REFRESH_DAYS = 365;
export const REFRESH_EVERY_DAYS = 30;
export const MAX_DETAILS_PER_RUN = 400;
// A window whose search finds one record is searched again this many times, a week wider each time.
export const MAX_WIDENINGS = 8;
// At most ten statements per permit keeps a batch at 500 or fewer; each batch is one D1 query.
const WRITE_CHUNK = 50;
const DAY_MS = 24 * 60 * 60 * 1000;
const SEARCH_BUTTON = 'ctl00$PlaceHolderMain$btnNewSearch';
const DATE_FIELD = 'ctl00$PlaceHolderMain$generalSearchForm$txtGS';
// Placeholder professional staff leave until the contractor's city license is on file.
const NO_PROFESSIONAL = /^NEED CITY LICENSE/i;
const NO_LICENSE = /^0+-0+$/;

const STATUS: Record<string, string> = {
  Submitted: 'applied',
  'Plan Review': 'applied',
  'In Review': 'applied',
  'Fees Due': 'applied',
  'Ready to Issue': 'applied',
  Issued: 'issued',
  Final: 'finaled',
  Finaled: 'finaled',
  Closed: 'finaled',
  Expired: 'expired',
  Canceled: 'cancelled',
  Cancelled: 'cancelled',
  Void: 'cancelled',
  Withdrawn: 'cancelled',
};

// Columns the grid row fills; a permit whose stored values differ is new or changed and gets its detail page fetched again.
export const SEARCH_COLUMNS = [
  'permit_number',
  'agency_id',
  'city_name',
  'county_fips',
  'permit_type',
  'work_type',
  'description',
  'status',
  'status_raw',
  'applied_on',
  'expires_on',
  'address',
  'address_norm',
  'detail_url',
] as const;
const DETAIL_COLUMNS = [
  'county_pin',
  'state_pin',
  'valuation_cents',
  'valuation_kind',
  'contractor_name',
  'contractor_name_norm',
  'contractor_license_number',
] as const;
const COLUMNS = [...SEARCH_COLUMNS, ...DETAIL_COLUMNS];
export type SearchRow = Record<(typeof SEARCH_COLUMNS)[number], string | null>;
type Row = SearchRow & Record<(typeof DETAIL_COLUMNS)[number], string | number | null>;

export interface Professional {
  name: string;
  address: string | null;
  licenseType: string | null;
  licenseNumber: string | null;
}

export interface Party {
  name: string;
  address: string | null;
}

export interface Detail {
  applicant: Party | null;
  professional: Professional | null;
  owner: Party | null;
  jobValue: number | null;
  parcel: string | null;
}

export interface Permit {
  row: Row;
  applicant: Party | null;
  professional: Professional | null;
  owner: Party | null;
}

// The grid columns every Accela module shows; a site may leave some out.
export interface GridRecord {
  number: string;
  href: string;
  opened: string | null;
  expires: string | null;
  type: string | null;
  subtype: string | null;
  projectName: string | null;
  address: string | null;
  description: string | null;
  statusRaw: string | null;
}

interface Pass {
  refresh: boolean;
  startedAt: string;
  from: string;
  to: string;
}

// Between passes the cursor keeps when the last refresh pass started; during one, the pass too.
interface Cursor {
  lastRefreshAt: string | null;
  pass?: Pass;
}

const UPSERT =
  recordUpsert(`INSERT INTO permits (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at,
  ${COLUMNS.join(', ')}) VALUES (${Array(7 + COLUMNS.length)
    .fill('?')
    .join(', ')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, source_as_of = excluded.source_as_of,
    removed_at = NULL,
    changed_at = CASE WHEN permits.content_hash = excluded.content_hash THEN permits.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}`);

const THIS_PERMIT = 'FROM permits WHERE source_id = ?1 AND source_record_id = ?2';
const PEOPLE_DELETE = `DELETE FROM people_index WHERE record_table = 'permits' AND record_id IN (SELECT id ${THIS_PERMIT})`;
const CONTACTS_DELETE = `DELETE FROM permit_contacts WHERE permit_id IN (SELECT id ${THIS_PERMIT})`;
const CONTACT_INSERT = `INSERT INTO permit_contacts (source_id, permit_id, role, role_raw, name, name_norm, license_number, address)
  SELECT source_id, id, ?3, ?4, ?5, ?6, ?7, ?8 ${THIS_PERMIT}`;
const PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id, source_as_of, first_seen_at)
  SELECT ?3, ?4, ?5, ?6, 'permits', id, ?7, source_id, source_as_of, ?8 ${THIS_PERMIT}`;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeHtml(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos|nbsp);/g, (_, entity: string) => {
    if (entity.startsWith('#x')) return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
    if (entity.startsWith('#')) return String.fromCodePoint(Number(entity.slice(1)));
    return ENTITIES[entity];
  });
}

export function text(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = decodeHtml(value.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
  return trimmed === '' ? null : trimmed;
}

// The text lines of an HTML fragment, split at line breaks and table rows.
function lines(html: string): string[] {
  return html
    .split(/<br\s*\/?>|<\/tr>/i)
    .map((line) => text(line))
    .filter((line): line is string => line !== null);
}

const attribute = (attributes: string, name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`, 'i').exec(attributes)?.[1];

// Every field a browser would post: inputs except buttons, checked boxes and radios, and each select's chosen option.
export function formFields(site: AccelaSearchSite, html: string): URLSearchParams {
  const form = new URLSearchParams();
  for (const input of html.matchAll(/<input\b([^>]*)>/gi)) {
    const name = attribute(input[1], 'name');
    const type = (attribute(input[1], 'type') ?? 'text').toLowerCase();
    if (name === undefined || ['button', 'image', 'submit', 'reset'].includes(type)) continue;
    if ((type === 'checkbox' || type === 'radio') && !/(?:^|\s)checked\b/i.test(input[1])) continue;
    form.append(decodeHtml(name), decodeHtml(attribute(input[1], 'value') ?? ''));
  }
  for (const select of html.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)) {
    const name = attribute(select[1], 'name');
    if (name === undefined) continue;
    const options = [...select[2].matchAll(/<option\b([^>]*)>/gi)].map((option) => option[1]);
    const chosen = options.find((option) => /(?:^|\s)selected\b/i.test(option)) ?? options[0];
    form.append(decodeHtml(name), decodeHtml((chosen === undefined ? undefined : attribute(chosen, 'value')) ?? ''));
  }
  if (!form.has('__VIEWSTATE')) throw new Error(`${site.id}: the search page has no __VIEWSTATE`);
  return form;
}

export function searchUrl(site: AccelaSearchSite): string {
  return `${site.acaUrl}/Cap/CapHome.aspx?module=${site.module}&TabName=${site.module}`;
}

const usDate = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;

function span(row: string, id: string): string | null {
  return text(new RegExp(`id="[^"]*_${id}"[^>]*>([\\s\\S]*?)</span>`).exec(row)?.[1]);
}

// One grid row per record; a temporary online application (`26TMP-003317`) has no detail link and is not a record yet.
export function gridRecords(site: AccelaSearchSite, html: string): GridRecord[] {
  const records: GridRecord[] = [];
  for (const [row] of html.matchAll(/<tr class="ACA_TabRow_(?:Odd|Even)[\s\S]*?(?=<tr class="ACA_TabRow_|<\/table>)/g)) {
    const href = /id="[^"]*_hlPermitNumber" href="([^"]+)"/.exec(row)?.[1];
    if (href === undefined) continue;
    const number = span(row, 'lblPermitNumber1');
    if (number === null) throw new Error(`${site.id}: a result row links ${href} but has no record number`);
    const date = span(row, 'lblUpdatedTime');
    const noDate = date === null && site.noDateColumn === true;
    const opened = noDate ? null : usDateToIso(date ?? '');
    if (opened === null && !noDate) throw new Error(`${site.id}: ${number} has an unreadable date "${date}"`);
    // Only some sites show the Expiration Date column, and a record may leave it empty.
    const expiration = span(row, 'lblExpirationDate');
    const expires = expiration === null ? null : usDateToIso(expiration);
    if (expires === null && expiration !== null) throw new Error(`${site.id}: ${number} has an unreadable expiration date "${expiration}"`);
    records.push({
      number,
      href: new URL(decodeHtml(href), site.acaUrl).href,
      opened,
      expires,
      type: span(row, 'lblType'),
      subtype: span(row, 'lblShortNote'),
      projectName: span(row, 'lblProjectName'),
      address: span(row, 'lblAddress'),
      description: span(row, 'lblDescription'),
      statusRaw: span(row, 'lblStatus'),
    });
  }
  return records;
}

export function gridRows(site: AccelaSite, html: string): SearchRow[] {
  return gridRecords(site, html).map((record) => ({
    permit_number: record.number,
    agency_id: site.agencyId,
    city_name: site.city,
    county_fips: site.countyFips,
    permit_type: record.type,
    work_type: record.projectName,
    description: record.description,
    status: record.statusRaw === null ? 'other' : (STATUS[record.statusRaw] ?? 'other'),
    status_raw: record.statusRaw,
    applied_on: record.opened,
    expires_on: record.expires,
    address: record.address,
    address_norm: addressNorm(record.address, site.city),
    detail_url: record.href,
  }));
}

// Some modules shorten the leading direction ("2120 No Mississippi Street").
const SHORT_DIRECTIONS: Record<string, string> = { NO: 'North', SO: 'South', EA: 'East', WE: 'West' };
const DIRECTIONS = /^(North|South|East|West|Northeast|Northwest|Southeast|Southwest|N|S|E|W|NE|NW|SE|SW)$/i;

// "2515 North White Bear Avenue, Unit 14, Maplewood MN 55109": the street, then the city before the state and ZIP.
// Some sites show only the street ("534 Lovell Ave W Unit 7"), which is in the site's own city.
// Accela puts the street direction first; parcels and the owner's address put it last ("2515 WHITE BEAR AVE N").
export function addressNorm(address: string | null, siteCity?: string): string | null {
  if (address === null) return null;
  const parts = address.split(',').map((part) => part.trim());
  const city = parts.length < 2 ? siteCity : /^(.+?)\s+[A-Z]{2}\s+\d{5}(?:-\d{4})?$/.exec(parts[parts.length - 1])?.[1];
  // Without a house number a street name matches every parcel on it.
  if (city === undefined || !/^\d/.test(parts[0])) return null;
  // Parcels keep the unit apart from the street.
  const words = parts[0].replace(/\s+(?:(?:Unit|Apt|Ste|Suite)\s+|#\s*)\S+$/i, '').split(/\s+/);
  if (words.length > 3) words[1] = SHORT_DIRECTIONS[words[1].toUpperCase()] ?? words[1];
  if (words.length > 3 && DIRECTIONS.test(words[1])) words.push(...words.splice(1, 1));
  return normalizeAddress(words.join(' '), city);
}

// The next page's postback target, or null on the last page.
export function nextPage(html: string): string | null {
  const target = /__doPostBack\(&#39;([^&]+)&#39;,&#39;&#39;\)">Next &gt;/.exec(html)?.[1];
  return target === undefined ? null : decodeHtml(target);
}

// A refused postback redirects to Error.aspx, which has neither a grid nor the no-results message. A search that finds
// one record redirects to that record's page instead of a grid.
function checkResults(site: AccelaSearchSite, html: string, what: string): 'rows' | 'none' | 'one' {
  if (/_noDataMessageForSearchResultList_lblMessage"[^>]*>\s*Your search returned no results/.test(html)) return 'none';
  if (html.includes('_gdvPermitList"')) return 'rows';
  if (html.includes('_lblRecordStatus"')) return 'one';
  throw new Error(`${site.id}: ${what} has no result grid`);
}

function labelled(html: string, label: string): string | null {
  const at = html.indexOf(`>${label}</span></h1>`);
  if (at === -1) return null;
  return /<span class="ACA_SmLabel[^"]*">([\s\S]*?)<\/span>\s*<\/div>/.exec(html.slice(at))?.[1] ?? null;
}

// "NAME / address lines / <license type>  <license number>": the type and number are split by two spaces, so the
// lines keep their inner spacing until the license line is found. Some sites put the email first; it is not stored.
function professional(html: string): Professional | null {
  const block = labelled(html, 'Licensed Professional:');
  if (block === null) return null;
  const [name, ...rest] = block
    .split(/<br\s*\/?>/i)
    .map((line) => decodeHtml(line.replace(/<[^>]*>/g, '')).trim())
    .filter((line) => line !== '' && !/^\S+@\S+$/.test(line));
  if (name === undefined || NO_PROFESSIONAL.test(name)) return null;
  const license = /^(.*?)\s{2,}(\S+)$/.exec(rest.at(-1) ?? '');
  const address = (license === null ? rest : rest.slice(0, -1)).map((line) => line.replace(/\s+/g, ' ')).join(', ');
  return {
    name: name.replace(/\s+/g, ' '),
    address: address === '' ? null : address,
    licenseType: text(license?.[1]),
    licenseNumber: license === null || NO_LICENSE.test(license[2]) ? null : license[2],
  };
}

export function owner(html: string): Party | null {
  const block = labelled(html, 'Owner:');
  if (block === null) return null;
  // The blue star marks the primary owner.
  const [name, ...rest] = lines(block.replace(/<span[^>]*>\s*\*\s*<\/span>/gi, ''));
  return name === undefined ? null : { name, address: rest.length === 0 ? null : rest.join(', ') };
}

// The applicant's business, else the person; phones and email are not stored, and no address is shown.
function applicant(html: string): Party | null {
  const block = labelled(html, 'Applicant:');
  if (block === null) return null;
  const field = (name: string) => text(new RegExp(`class='contactinfo_${name}'>([^<]*)<`).exec(block)?.[1]);
  const person = text(['firstname', 'middlename', 'lastname'].map(field).join(' '));
  const name = field('businessname') ?? person;
  return name === null ? null : { name, address: null };
}

export function parseDetail(site: AccelaSite, html: string, url: string): Detail {
  if (!html.includes('_lblRecordStatus"')) throw new Error(`${site.id}: ${url} has no record detail`);
  // Sites label the same field "Job Value($):" or "Work Valuation ($):".
  const value = text(/(?:Job Value|Work Valuation) ?\(\$\):<\/h2><\/span><span[^>]*>([^<]*)</.exec(html)?.[1]);
  const jobValue = value === null ? null : Number(value.replace(/[$,]/g, ''));
  if (jobValue !== null && !Number.isFinite(jobValue)) throw new Error(`${site.id}: ${url} has a non-numeric Job Value "${value}"`);
  return {
    applicant: applicant(html),
    professional: professional(html),
    owner: owner(html),
    jobValue,
    parcel: text(/Parcel Number:([^<]*)</.exec(html)?.[1]),
  };
}

export function toPermit(site: AccelaSite, searchRow: SearchRow, detail: Detail): Permit {
  const { professional: pro, jobValue, parcel } = detail;
  return {
    row: {
      ...searchRow,
      county_pin: parcel,
      state_pin: parcel !== null && new RegExp(`^\\d{${site.pinDigits}}$`).test(parcel) ? `${site.countyFips}-${parcel}` : null,
      // Accela shows $0.00 when no value was entered.
      valuation_cents: jobValue === null || jobValue === 0 ? null : Math.round(jobValue * 100),
      valuation_kind: jobValue === null || jobValue === 0 ? null : 'estimated',
      contractor_name: pro?.name ?? null,
      contractor_name_norm: normalizeName(pro?.name ?? null),
      contractor_license_number: pro?.licenseNumber ?? null,
    },
    applicant: detail.applicant,
    professional: pro,
    owner: detail.owner,
  };
}

export async function readPage(site: AccelaSearchSite, response: Response, what: string): Promise<string> {
  if (!response.ok) throw new Error(`${site.id}: ${what} answered HTTP ${response.status}`);
  return response.text();
}

function postForm(site: AccelaSearchSite, fetch: SourceFetch, form: URLSearchParams): Promise<Response> {
  // Accela refuses a postback without Referer and Origin as possible request forgery.
  const headers = { 'content-type': 'application/x-www-form-urlencoded', referer: searchUrl(site), origin: new URL(site.acaUrl).origin };
  return fetch(searchUrl(site), { method: 'POST', headers, body: form.toString() });
}

// Returns the permit numbers whose stored grid columns differ from the page's, or that are not stored yet.
async function changedRows(site: AccelaSite, context: IngestContext, rows: SearchRow[]): Promise<SearchRow[]> {
  if (rows.length === 0) return [];
  const { results } = await context.db
    .prepare(
      `SELECT ${SEARCH_COLUMNS.join(', ')} FROM permits
       WHERE source_id = '${site.id}' AND source_record_id IN (${rows.map(() => '?').join(', ')})`,
    )
    .bind(...rows.map((row) => row.permit_number))
    .all<SearchRow>();
  context.budget.queriesLeft -= 1;
  const key = (row: SearchRow) => JSON.stringify(SEARCH_COLUMNS.map((column) => row[column]));
  const stored = new Map(results.map((row) => [row.permit_number, key(row)]));
  return rows.filter((row) => stored.get(row.permit_number as string) !== key(row));
}

async function permitStatements(site: AccelaSite, context: IngestContext, permit: Permit): Promise<D1PreparedStatement[]> {
  const { db, now } = context;
  const values = COLUMNS.map((column) => permit.row[column]);
  const hash = await contentHash([...values, permit.applicant, permit.professional, permit.owner]);
  const id = permit.row.permit_number as string;
  const statements = [
    db.prepare(PEOPLE_DELETE).bind(site.id, id),
    db.prepare(CONTACTS_DELETE).bind(site.id, id),
    ...upsertStatements(db, UPSERT, site.id, id, now, now, hash, now, now, ...values),
  ];
  const pro = permit.professional;
  const contacts: [string, 'applicant' | 'contractor' | 'owner', string | null, string | null, string | null, string][] = [];
  if (permit.applicant !== null) contacts.push([permit.applicant.name, 'applicant', 'Applicant', null, null, 'permit_applicant']);
  if (pro !== null) contacts.push([pro.name, 'contractor', pro.licenseType, pro.licenseNumber, pro.address, 'permit_contractor']);
  if (permit.owner !== null) contacts.push([permit.owner.name, 'owner', 'Owner', null, permit.owner.address, 'permit_owner']);
  for (const [name, role, roleRaw, license, address, peopleRole] of contacts) {
    const norm = normalizeName(name);
    statements.push(db.prepare(CONTACT_INSERT).bind(site.id, id, role, roleRaw, name, norm, license, address));
    if (norm === null) continue;
    const kind = isBusinessName(name) ? 'business' : 'unknown';
    // A license number is the one identifier the source shares with the DLI license rows.
    statements.push(db.prepare(PEOPLE_INSERT).bind(site.id, id, name, norm, kind, peopleRole, license, now));
  }
  return statements;
}

async function writePermits(site: AccelaSite, context: IngestContext, permits: Permit[]): Promise<number> {
  let changed = 0;
  for (let start = 0; start < permits.length; start += WRITE_CHUNK) {
    const chunk = permits.slice(start, start + WRITE_CHUNK);
    const statements = await Promise.all(chunk.map((permit) => permitStatements(site, context, permit)));
    const results = await context.db.batch<{ changed_at?: string }>(statements.flat());
    context.budget.queriesLeft -= 1;
    changed += results.filter((result) => result.results[0]?.changed_at === context.now).length;
  }
  return changed;
}

export interface WindowResult {
  complete: boolean;
  fetched: number;
  changed: number;
  // The search found one record, so Accela showed its page and no grid row to read.
  oneRecord?: true;
}

// Stores one result page's rows, adding to `result` and setting `complete` to false when it stopped early.
export type PageReader = (html: string, result: WindowResult, fetch: SourceFetch) => Promise<void>;

// Searches one date window and reads it page by page. Out of time, or when `readRows` stops early, it reports the
// window incomplete; the next run searches it again.
export async function searchWindow(
  site: AccelaSearchSite,
  context: IngestContext,
  from: string,
  to: string,
  readRows: PageReader,
): Promise<WindowResult> {
  const fetch = withCookieJar(context.fetch);
  const what = `the ${from} to ${to} search`;
  const form = formFields(site, await readPage(site, await fetch(searchUrl(site)), 'the search page'));
  form.set(`${DATE_FIELD}StartDate`, usDate(from));
  form.set(`${DATE_FIELD}EndDate`, usDate(to));
  form.set('__EVENTTARGET', SEARCH_BUTTON);
  form.set('__EVENTARGUMENT', '');
  let html = await readPage(site, await postForm(site, fetch, form), what);
  const result: WindowResult = { complete: true, fetched: 0, changed: 0 };
  const found = checkResults(site, html, what);
  if (found === 'none') return result;
  if (found === 'one') return { ...result, oneRecord: true };
  for (;;) {
    await readRows(html, result, fetch);
    const next = nextPage(html);
    if (!result.complete || next === null) return result;
    if (!hasBudget(context.budget)) return { ...result, complete: false };
    const page = formFields(site, html);
    page.set('__EVENTTARGET', next);
    page.set('__EVENTARGUMENT', '');
    html = await readPage(site, await postForm(site, fetch, page), `${what}'s next page`);
    checkResults(site, html, `${what}'s next page`);
  }
}

// Stores each page's new or changed permits with their detail, up to the run's detail limit; the next run skips the
// permits now stored.
function readWindow(site: AccelaSite, context: IngestContext, from: string, to: string, detailsLeft: number): Promise<WindowResult> {
  return searchWindow(site, context, from, to, async (html, result, fetch) => {
    const permits: Permit[] = [];
    for (const row of await changedRows(site, context, gridRows(site, html))) {
      if (!hasBudget(context.budget) || result.fetched >= detailsLeft) {
        result.complete = false;
        break;
      }
      const url = row.detail_url as string;
      permits.push(toPermit(site, row, parseDetail(site, await readPage(site, await fetch(url), url), url)));
      result.fetched += 1;
    }
    result.changed += await writePermits(site, context, permits);
  });
}

// ISO dates compare as strings.
const earlier = (a: string, b: string) => (a < b ? a : b);
const later = (a: string, b: string) => (a > b ? a : b);

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function startPass(site: AccelaSearchSite, cursor: Cursor, now: string): Pass {
  const today = centralDate(new Date(now));
  const ago = (days: number) => centralDate(new Date(Date.parse(now) - days * DAY_MS));
  const refresh = cursor.lastRefreshAt === null || Date.parse(now) - Date.parse(cursor.lastRefreshAt) >= REFRESH_EVERY_DAYS * DAY_MS;
  let from = cursor.lastRefreshAt === null ? site.firstOpenedDate : ago(refresh ? REFRESH_DAYS : RECENT_DAYS);
  if (from < site.firstOpenedDate) from = site.firstOpenedDate;
  return { refresh, startedAt: now, from, to: today };
}

export type WindowReader = (from: string, to: string, detailsLeft: number) => Promise<WindowResult>;

// First load: every record opened since the site's first date. Daily: records opened in the last 30 days; every 30
// days: the last year, so later status changes are caught.
export async function runAccelaPasses(site: AccelaSearchSite, context: IngestContext, readDates: WindowReader): Promise<IngestResult> {
  const cursor: Cursor = context.cursor === null ? { lastRefreshAt: null } : JSON.parse(context.cursor);
  if (cursor.pass === undefined) cursor.pass = startPass(site, cursor, context.now);
  const pass = cursor.pass;
  let rowsChanged = 0;
  let fetched = 0;
  const pause = (): IngestResult => ({ done: false, cursor: JSON.stringify(cursor), rowsChanged });
  while (pass.from <= pass.to) {
    if (!hasBudget(context.budget) || fetched >= MAX_DETAILS_PER_RUN) return pause();
    let from = pass.from;
    let end = earlier(addDays(pass.from, WINDOW_DAYS - 1), pass.to);
    let window = await readDates(from, end, MAX_DETAILS_PER_RUN - fetched);
    // Later weeks first, then earlier ones; the records already stored are not fetched again.
    for (let widened = 0; window.oneRecord && widened < MAX_WIDENINGS; widened++) {
      if (!hasBudget(context.budget)) return pause();
      if (end < pass.to) end = earlier(addDays(end, WINDOW_DAYS), pass.to);
      else if (from > site.firstOpenedDate) from = later(addDays(from, -WINDOW_DAYS), site.firstOpenedDate);
      else break;
      window = await readDates(from, end, MAX_DETAILS_PER_RUN - fetched);
    }
    // A one-record window is an Accela quirk, not a changed layout (checkResults throws on that), so every window counts
    // as read and its skip alone never fails the source.
    countRead(context);
    if (window.oneRecord) skip(context, `${site.id}: the ${from} to ${end} search finds one record and shows no grid row for it`);
    fetched += window.fetched;
    rowsChanged += window.changed;
    if (!window.complete) return pause();
    pass.from = addDays(end, 1);
  }
  const done: Cursor = { lastRefreshAt: pass.refresh ? pass.startedAt : cursor.lastRefreshAt };
  return { done: true, cursor: JSON.stringify(done), rowsChanged };
}

// Only records whose grid row is new or changed get their detail page fetched.
export function ingestAccelaPermits(site: AccelaSite, context: IngestContext): Promise<IngestResult> {
  return runAccelaPasses(site, context, (from, to, detailsLeft) => readWindow(site, context, from, to, detailsLeft));
}

export function accelaPermitsSource(site: AccelaSite): IngestSource {
  return { id: site.id, intervalHours: 24, run: (context) => ingestAccelaPermits(site, context) };
}
