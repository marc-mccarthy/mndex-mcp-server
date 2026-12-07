import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import type { Env } from '../env.js';
import { text } from '../ingest/accela-permits.js';
import { cachedAnswer, fetchLiveJson } from './live.js';
import { errorMessage, errorResult, jsonResult } from './result.js';
import { LIVE_SOURCE_INFO, type SourceRef, sourceRef } from './sources.js';

export interface RoadConditionsArgs {
  route?: string;
  words?: string;
  latitude?: number;
  longitude?: number;
  radius_miles?: number;
  include_normal?: boolean;
  limit?: number;
  cursor?: string;
}

export const EVENTS_URL = 'https://api-511x-mn.carsprogram.org/events/map-features';
const SOURCE_ID = 'mndot-511';
const CACHE_SECONDS = 60;
const NORMAL = 'Normal Driving Conditions';
const EARTH_RADIUS_MILES = 3958.8;

export const roadConditionsInput = fromJsonSchema<RoadConditionsArgs>({
  type: 'object',
  properties: {
    route: { type: 'string', minLength: 1, maxLength: 30, description: 'Road as 511 names it, e.g. "I-94", "US 10", "MN 36".' },
    words: {
      type: 'string',
      minLength: 1,
      maxLength: 100,
      description: 'Words that must all appear in the event, e.g. a city ("Rochester"), "crash" or "closed".',
    },
    latitude: { type: 'number', minimum: 43, maximum: 49.5, description: 'With longitude: only events near this point.' },
    longitude: { type: 'number', minimum: -97.5, maximum: -89, description: 'With latitude: only events near this point.' },
    radius_miles: { type: 'number', minimum: 0.1, maximum: 100, default: 10, description: 'Distance from the point.' },
    include_normal: {
      type: 'boolean',
      default: false,
      description: 'Also list road segments reporting normal driving conditions.',
    },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25, description: 'Events per page.' },
    cursor: { type: 'string', pattern: '^\\d{1,4}$', description: 'next_cursor from the previous page.' },
  },
  additionalProperties: false,
});

interface Feature {
  properties?: {
    id?: string;
    title?: string | null;
    route?: string | null;
    priority?: number | null;
    verified?: boolean | null;
    updated?: number | null;
    fromTo?: string | null;
    eventReport?: {
      eventDescription?: { headlinePhrase?: string | null; locationDescription?: string | null; descriptionFull?: string | null } | null;
      beginTime?: { time?: number | null } | null;
      endTime?: { time?: number | null } | null;
    } | null;
  } | null;
  geometry?: { coordinates?: unknown } | null;
}

interface RoadEvent {
  id: string;
  headline: string | null;
  title: string | null;
  route: string | null;
  location: string | null;
  description: string | null;
  from_to: string | null;
  priority: number | null;
  verified: boolean;
  starts_at: string | null;
  ends_at: string | null;
  updated_at: string | null;
  latitude: number | null;
  longitude: number | null;
  distance_miles?: number;
  source: SourceRef;
}

interface Answer {
  events: RoadEvent[];
  total: number;
  fetched_at: string;
  next_cursor: string | null;
}

const isoTime = (ms: number | null | undefined) => (typeof ms === 'number' ? new Date(ms).toISOString() : null);

const routeKey = (route: string) => route.toUpperCase().replace(/[^A-Z0-9]/g, '');

// Every [lon, lat] pair in a GeoJSON Point, LineString or Multi* coordinates array.
function points(coordinates: unknown): [number, number][] {
  if (!Array.isArray(coordinates)) return [];
  if (typeof coordinates[0] === 'number' && typeof coordinates[1] === 'number') return [[coordinates[0], coordinates[1]]];
  return coordinates.flatMap(points);
}

function milesBetween(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.sqrt(a));
}

function toEvent(feature: Feature, fetchedAt: string): RoadEvent | null {
  const props = feature.properties;
  if (!props?.id) return null;
  const report = props.eventReport;
  const description = report?.eventDescription;
  const [first] = points(feature.geometry?.coordinates);
  const updatedAt = isoTime(props.updated);
  return {
    id: props.id,
    headline: description?.headlinePhrase ?? null,
    title: props.title ?? null,
    route: props.route ?? null,
    location: description?.locationDescription ?? null,
    description: text(description?.descriptionFull),
    from_to: props.fromTo ?? null,
    priority: props.priority ?? null,
    verified: props.verified === true,
    starts_at: isoTime(report?.beginTime?.time),
    ends_at: isoTime(report?.endTime?.time),
    updated_at: updatedAt,
    latitude: first?.[1] ?? null,
    longitude: first?.[0] ?? null,
    source: sourceRef(SOURCE_ID, null, updatedAt ?? fetchedAt),
  };
}

function nearestMiles(feature: Feature, latitude: number, longitude: number): number {
  const distances = points(feature.geometry?.coordinates).map(([lon, lat]) => milesBetween(latitude, longitude, lat, lon));
  return distances.length === 0 ? Number.POSITIVE_INFINITY : Math.min(...distances);
}

function matches(event: RoadEvent, args: RoadConditionsArgs): boolean {
  if (!args.include_normal && event.headline === NORMAL) return false;
  if (args.route !== undefined && (event.route === null || routeKey(event.route) !== routeKey(args.route))) return false;
  if (args.words === undefined) return true;
  const haystack = [event.headline, event.title, event.location, event.description, event.from_to].join(' ').toLowerCase();
  return args.words
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== '')
    .every((word) => haystack.includes(word));
}

const byPriority = (a: RoadEvent, b: RoadEvent) =>
  (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER) ||
  (b.updated_at ?? '').localeCompare(a.updated_at ?? '') ||
  a.id.localeCompare(b.id);

async function loadAnswer(env: Env, args: RoadConditionsArgs, offset: number, limit: number): Promise<Answer> {
  const body = (await fetchLiveJson(env, LIVE_SOURCE_INFO[SOURCE_ID].name, EVENTS_URL)) as { features?: unknown };
  if (!Array.isArray(body?.features)) throw new Error('Minnesota 511 sent no features list');
  const fetchedAt = new Date().toISOString();
  const near = args.latitude !== undefined && args.longitude !== undefined;
  const radius = args.radius_miles ?? 10;
  const events: RoadEvent[] = [];
  for (const feature of body.features as Feature[]) {
    const event = toEvent(feature, fetchedAt);
    if (event === null || !matches(event, args)) continue;
    if (near) {
      const miles = nearestMiles(feature, args.latitude as number, args.longitude as number);
      if (miles > radius) continue;
      event.distance_miles = Math.round(miles * 10) / 10;
    }
    events.push(event);
  }
  events.sort(byPriority);
  const page = events.slice(offset, offset + limit);
  const next = offset + limit < events.length ? String(offset + limit) : null;
  return { events: page, total: events.length, fetched_at: fetchedAt, next_cursor: next };
}

export async function roadConditions(env: Env, args: RoadConditionsArgs): Promise<CallToolResult> {
  if ((args.latitude === undefined) !== (args.longitude === undefined)) return errorResult('give latitude and longitude together');
  const offset = Number(args.cursor ?? 0);
  const limit = args.limit ?? 25;
  const key = [
    'road_conditions',
    args.route === undefined ? '' : routeKey(args.route),
    args.words?.toLowerCase().trim().split(/\s+/).join(' ') ?? '',
    args.latitude ?? '',
    args.longitude ?? '',
    args.radius_miles ?? 10,
    args.include_normal === true,
    offset,
    limit,
  ].join('|');
  try {
    return jsonResult(await cachedAnswer(env.DB, key, CACHE_SECONDS, () => loadAnswer(env, args, offset, limit)));
  } catch (error) {
    return errorResult(`road_conditions failed: ${errorMessage(error)}`);
  }
}
