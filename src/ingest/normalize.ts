const BUSINESS_SUFFIX = /(?:\s+AND)?\s+(LLC|INC|CO|CORP|COMPANY|CORPORATION|LTD|LLP)$/;

export function isoSeconds(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function blankToNull(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

function cleanName(name: string): string {
  return name
    .toUpperCase()
    .replace(/&/g, ' AND ')
    .replace(/[.'’]/g, '')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

// Single letters that open a name ("C S", from "C. S.") become one word ("CS", as from "C.S."); a person's middle
// initials ("CHRISTOPHER W A LUDENS") stay apart.
function joinInitials(words: string[]): string[] {
  const lead = words.findIndex((word) => !/^[A-Z]$/.test(word));
  const initials = lead === -1 ? words.length : lead;
  return initials < 2 ? words : [words.slice(0, initials).join(''), ...words.slice(initials)];
}

// `name_norm`: uppercase words without punctuation, leading initials joined, a leading or trailing THE and every trailing
// business suffix dropped, so "SNELLING CO, THE" and "The Snelling Company" both give SNELLING.
export function normalizeName(name: string | null): string | null {
  if (name === null) return null;
  let normalized = joinInitials(cleanName(name).split(' '))
    .join(' ')
    .replace(/^THE (?=\S)/, '');
  for (let previous = ''; previous !== normalized; ) {
    previous = normalized;
    normalized = normalized.replace(/\s+THE$/, '').replace(BUSINESS_SUFFIX, '');
  }
  return normalized === '' ? null : normalized;
}

export function isBusinessName(name: string): boolean {
  return BUSINESS_SUFFIX.test(cleanName(name));
}

// USPS street suffix and direction abbreviations (Publication 28), for the street types Minnesota sources use.
const STREET_TYPE: Record<string, string> = {
  ALLEY: 'ALY',
  AVENUE: 'AVE',
  BEND: 'BND',
  BOULEVARD: 'BLVD',
  CIRCLE: 'CIR',
  COURT: 'CT',
  COVE: 'CV',
  CROSSING: 'XING',
  CURVE: 'CURV',
  DRIVE: 'DR',
  EXPRESSWAY: 'EXPY',
  FREEWAY: 'FWY',
  GLEN: 'GLN',
  HIGHWAY: 'HWY',
  HILL: 'HL',
  LA: 'LN',
  LANE: 'LN',
  PARKWAY: 'PKWY',
  PLACE: 'PL',
  POINT: 'PT',
  RIDGE: 'RDG',
  ROAD: 'RD',
  SQUARE: 'SQ',
  STREET: 'ST',
  TERRACE: 'TER',
  TRAIL: 'TRL',
};
const USPS: Record<string, string> = {
  ...STREET_TYPE,
  NORTH: 'N',
  SOUTH: 'S',
  EAST: 'E',
  WEST: 'W',
  NORTHEAST: 'NE',
  NORTHWEST: 'NW',
  SOUTHEAST: 'SE',
  SOUTHWEST: 'SW',
};

const STREET_TYPES = new Set([...Object.values(STREET_TYPE), 'WAY']);
// USPS secondary unit designators (Publication 28, C2) that are never a street name's own words.
const UNIT_WORDS = new Set(['APT', 'APARTMENT', 'UNIT', 'STE', 'SUITE', 'FL', 'FLR', 'FLOOR', 'RM', 'ROOM', 'BLDG', 'LOT', 'SPC', 'TRLR']);
const FLOOR_WORDS = new Set(['FL', 'FLR', 'FLOOR']);

// Where the unit starts, after at least a number and a street word: a designator with a value that is not a
// street type ("UNIT 2", not "UNIT ST"), or an ordinal floor ("2ND FL").
function unitStart(words: string[]): number {
  return words.findIndex((word, index) => {
    const next = words[index + 1];
    if (index < 2 || next === undefined) return false;
    if (UNIT_WORDS.has(word)) return !STREET_TYPES.has(next);
    return /^\d+(ST|ND|RD|TH)$/.test(word) && FLOOR_WORDS.has(next);
  });
}

function streetWords(street: string): string[] {
  return street
    .toUpperCase()
    .replace(/[.,#']/g, ' ')
    .split(/\s+/)
    .filter((word) => word !== '')
    .map((word) => USPS[word] ?? word);
}

// A street without its unit: everything from a `#` with words before it, else from a unit designator, is dropped.
function normalizeStreet(street: string): string {
  const hash = street.indexOf('#');
  const cut = hash === -1 ? [] : streetWords(street.slice(0, hash));
  // "Suite #200" leaves its designator before the `#`.
  const before = cut.length > 2 && UNIT_WORDS.has(cut[cut.length - 1]) ? cut.slice(0, -1) : cut;
  const words = before.length > 0 ? before : streetWords(street);
  const unit = unitStart(words);
  return (unit === -1 ? words : words.slice(0, unit)).join(' ');
}

// A city or county name in one form: uppercase, no periods or commas, single spaces, and ST as SAINT.
export function normalizePlace(name: string | null): string | null {
  const words = (name ?? '')
    .toUpperCase()
    .replace(/[.,]/g, ' ')
    .split(/\s+/)
    .filter((word) => word !== '')
    .map((word) => (word === 'ST' ? 'SAINT' : word));
  return words.length === 0 ? null : words.join(' ');
}

// `address_norm`: a street without its unit, uppercase with USPS abbreviations, then `|` and the city (normalizePlace).
export function normalizeAddress(street: string | null, city: string | null): string | null {
  if (street === null) return null;
  const streetNorm = normalizeStreet(street);
  const cityNorm = normalizePlace(city);
  return streetNorm === '' || cityNorm === null ? null : `${streetNorm}|${cityNorm}`;
}

// A stored address_norm under the current rules. The old rules kept a `#` unit as plain words, so a raw address with a
// `#` is normalized again when the old rules gave this street from it; otherwise the stored street and city are.
export function renormalizeAddress(addressNorm: string, raw: string | null): string {
  const bar = addressNorm.lastIndexOf('|');
  if (bar <= 0) return addressNorm;
  const street = addressNorm.slice(0, bar);
  const fromRaw = raw?.includes('#') && streetWords(raw).join(' ') === street;
  return normalizeAddress(fromRaw ? raw : street, addressNorm.slice(bar + 1)) ?? addressNorm;
}

// `agency_id`: `county-<name>` for "<name> County", `city-<name>` for "City of <name>", else the whole name; a trailing ", MN" is dropped.
export function agencyId(name: string): string {
  const base = name.replace(/,\s*MN$/i, '').trim();
  const county = /^(.+?)\s+County$/i.exec(base);
  const city = /^City of\s+(.+)$/i.exec(base);
  const [prefix, rest] = county ? ['county-', county[1]] : city ? ['city-', city[1]] : ['', base];
  const slug = rest
    .toLowerCase()
    .replace(/['’.]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return prefix + slug;
}

const CENTRAL_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' });

export function centralDate(date: Date): string {
  return CENTRAL_DATE.format(date);
}

const CENTRAL_PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago',
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
});

function centralWallClock(instant: number): number {
  const part = (type: string) => Number(CENTRAL_PARTS.formatToParts(instant).find((entry) => entry.type === type)?.value);
  return Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'));
}

// `M/D/YYYY h:mm AM` read as Minnesota wall-clock time, returned as UTC.
export function usDateTimeToIso(value: string): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(value.trim());
  if (match === null) return null;
  const hour = (Number(match[4]) % 12) + (match[6].toUpperCase() === 'PM' ? 12 : 0);
  const wall = Date.UTC(Number(match[3]), Number(match[1]) - 1, Number(match[2]), hour, Number(match[5]));
  const guess = wall + 6 * 60 * 60 * 1000;
  return isoSeconds(new Date(guess + wall - centralWallClock(guess)));
}

export function usDateToIso(value: string): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  if (match === null) return null;
  return `${match[3]}-${match[1].padStart(2, '0')}-${match[2].padStart(2, '0')}`;
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

// `March 2, 2026` (or `Mar. 2, 2026`) as `2026-03-02`.
export function monthDateToIso(value: string): string | null {
  const match = /^([a-z]{3,9})\.? (\d{1,2}), (\d{4})$/i.exec(value.trim());
  const month = match === null ? -1 : MONTHS.findIndex((name) => name.startsWith(match[1].toLowerCase()));
  if (match === null || month === -1) return null;
  return `${match[3]}-${String(month + 1).padStart(2, '0')}-${match[2].padStart(2, '0')}`;
}

export function httpDateToIso(value: string | null): string | null {
  if (value === null) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : isoSeconds(date);
}

export async function contentHash(values: unknown[]): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(values)));
  return Array.from(new Uint8Array(digest).slice(0, 8), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
