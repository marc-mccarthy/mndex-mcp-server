import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import type { Env } from '../env.js';
import { text } from '../ingest/accela-permits.js';
import {
  cachedAnswer,
  DEFAULT_RADIUS_MILES,
  distanceFrom,
  fetchLiveJson,
  geoPoints,
  halfPoint,
  hasAllWords,
  livePage,
  NEAR_PROPERTIES,
  type NearArgs,
  PAGE_PROPERTIES,
  routeKey,
  wordsKey,
} from './live.js';
import { errorMessage, errorResult, jsonResult } from './result.js';
import { LIVE_SOURCE_INFO, type SourceRef, sourceRef } from './sources.js';

export interface RoadConditionsArgs extends NearArgs {
  route?: string;
  words?: string;
  include_normal?: boolean;
  limit?: number;
  cursor?: string;
}

export const EVENTS_URL = 'https://api-511x-mn.carsprogram.org/events/map-features';
const SOURCE_ID = 'mndot-511';
const CACHE_SECONDS = 60;
const NORMAL = 'Normal Driving Conditions';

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
    ...NEAR_PROPERTIES,
    include_normal: {
      type: 'boolean',
      default: false,
      description: 'Also list road segments reporting normal driving conditions.',
    },
    ...PAGE_PROPERTIES,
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

function toEvent(feature: Feature, fetchedAt: string): RoadEvent | null {
  const props = feature.properties;
  if (!props?.id) return null;
  const report = props.eventReport;
  const description = report?.eventDescription;
  const [first] = geoPoints(feature.geometry?.coordinates);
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

function matches(event: RoadEvent, args: RoadConditionsArgs): boolean {
  if (!args.include_normal && event.headline === NORMAL) return false;
  if (args.route !== undefined && (event.route === null || routeKey(event.route) !== routeKey(args.route))) return false;
  return hasAllWords([event.headline, event.title, event.location, event.description, event.from_to], args.words);
}

const byPriority = (a: RoadEvent, b: RoadEvent) =>
  (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER) ||
  (b.updated_at ?? '').localeCompare(a.updated_at ?? '') ||
  a.id.localeCompare(b.id);

async function loadAnswer(env: Env, args: RoadConditionsArgs): Promise<Answer> {
  const body = (await fetchLiveJson(env, LIVE_SOURCE_INFO[SOURCE_ID].name, EVENTS_URL)) as { features?: unknown };
  if (!Array.isArray(body?.features)) throw new Error(`${LIVE_SOURCE_INFO[SOURCE_ID].name} sent no features list`);
  const fetchedAt = new Date().toISOString();
  const events: RoadEvent[] = [];
  for (const feature of body.features as Feature[]) {
    const event = toEvent(feature, fetchedAt);
    if (event === null || !matches(event, args)) continue;
    const miles = distanceFrom(args, feature.geometry?.coordinates);
    if (miles === null) continue;
    if (miles !== undefined) event.distance_miles = miles;
    events.push(event);
  }
  const page = livePage(events.sort(byPriority), args.cursor, args.limit);
  return { events: page.results, total: page.total, fetched_at: fetchedAt, next_cursor: page.next_cursor };
}

export async function roadConditions(env: Env, args: RoadConditionsArgs): Promise<CallToolResult> {
  if (halfPoint(args)) return errorResult('give latitude and longitude together');
  const key = `road_conditions|${JSON.stringify([
    args.route === undefined ? '' : routeKey(args.route),
    wordsKey(args.words),
    args.latitude ?? null,
    args.longitude ?? null,
    args.radius_miles ?? DEFAULT_RADIUS_MILES,
    args.include_normal === true,
    Number(args.cursor ?? 0),
    args.limit ?? 25,
  ])}`;
  try {
    return jsonResult(await cachedAnswer(env.DB, key, CACHE_SECONDS, () => loadAnswer(env, args)));
  } catch (error) {
    return errorResult(`road_conditions failed: ${errorMessage(error)}`);
  }
}
