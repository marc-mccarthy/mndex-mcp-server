import type { Env } from '../env.js';
import { errorMessage, ToolError } from './result.js';

const LIVE_TIMEOUT_MS = 20_000;

export async function fetchLiveJson(env: Env, sourceName: string, url: string): Promise<unknown> {
  const userAgent = env.SOURCE_USER_AGENT?.trim();
  if (!userAgent) throw new ToolError('SOURCE_USER_AGENT is empty; set it in the MNdex 1Password item');
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { 'User-Agent': userAgent, Accept: 'application/json' },
      signal: AbortSignal.timeout(LIVE_TIMEOUT_MS),
    });
  } catch (error) {
    throw new ToolError(`${sourceName} did not answer: ${errorMessage(error)}`);
  }
  if (!response.ok) throw new ToolError(`${sourceName} answered HTTP ${response.status}`);
  try {
    return await response.json();
  } catch {
    throw new ToolError(`${sourceName} sent a response that is not JSON`);
  }
}

// A live tool's answer, kept in live_cache under key for ttlSeconds (DATA DESIGN 8).
export async function cachedAnswer<T>(db: D1Database, key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
  const now = new Date();
  const hit = await db
    .prepare('SELECT body FROM live_cache WHERE key = ? AND expires_at > ?')
    .bind(key, now.toISOString())
    .first<{ body: string }>();
  if (hit !== null) return JSON.parse(hit.body) as T;
  const answer = await load();
  await db
    .prepare(
      'INSERT INTO live_cache (key, body, expires_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET body = excluded.body, expires_at = excluded.expires_at',
    )
    .bind(key, JSON.stringify(answer), new Date(now.getTime() + ttlSeconds * 1000).toISOString())
    .run();
  return answer;
}

export interface NearArgs {
  latitude?: number;
  longitude?: number;
  radius_miles?: number;
}

export const DEFAULT_RADIUS_MILES = 10;

export const NEAR_PROPERTIES = {
  latitude: { type: 'number', minimum: 43, maximum: 49.5, description: 'With longitude: only results near this point.' },
  longitude: { type: 'number', minimum: -97.5, maximum: -89, description: 'With latitude: only results near this point.' },
  radius_miles: { type: 'number', minimum: 0.1, maximum: 100, default: DEFAULT_RADIUS_MILES, description: 'Distance from the point.' },
} as const;

export const PAGE_PROPERTIES = {
  limit: { type: 'integer', minimum: 1, maximum: 100, default: 25, description: 'Results per page.' },
  cursor: { type: 'string', pattern: '^\\d{1,4}$', description: 'next_cursor from the previous page.' },
} as const;

export const halfPoint = (args: NearArgs) => (args.latitude === undefined) !== (args.longitude === undefined);

const EARTH_RADIUS_MILES = 3958.8;

// Every [lon, lat] pair in a GeoJSON Point, LineString or Multi* coordinates array.
export function geoPoints(coordinates: unknown): [number, number][] {
  if (!Array.isArray(coordinates)) return [];
  if (typeof coordinates[0] === 'number' && typeof coordinates[1] === 'number') return [[coordinates[0], coordinates[1]]];
  return coordinates.flatMap(geoPoints);
}

function milesBetween(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.sqrt(a));
}

// Miles from the asked point to the nearest of coordinates, to a tenth; undefined when no point was asked, null when out of range.
export function distanceFrom(args: NearArgs, coordinates: unknown): number | null | undefined {
  if (args.latitude === undefined || args.longitude === undefined) return undefined;
  const { latitude, longitude } = args;
  const miles = Math.min(...geoPoints(coordinates).map(([lon, lat]) => milesBetween(latitude, longitude, lat, lon)));
  return miles <= (args.radius_miles ?? DEFAULT_RADIUS_MILES) ? Math.round(miles * 10) / 10 : null;
}

export const routeKey = (route: string) => route.toUpperCase().replace(/[^A-Z0-9]/g, '');

export const wordsKey = (words: string | undefined) => words?.toLowerCase().trim().split(/\s+/).join(' ') ?? '';

export function hasAllWords(fields: (string | null)[], words: string | undefined): boolean {
  if (words === undefined) return true;
  const haystack = fields.join(' ').toLowerCase();
  return wordsKey(words)
    .split(' ')
    .every((word) => haystack.includes(word));
}

export interface LivePage<T> {
  results: T[];
  total: number;
  next_cursor: string | null;
}

export function livePage<T>(items: T[], cursor: string | undefined, limit: number | undefined): LivePage<T> {
  const offset = Number(cursor ?? 0);
  const end = offset + (limit ?? 25);
  return { results: items.slice(offset, end), total: items.length, next_cursor: end < items.length ? String(end) : null };
}
