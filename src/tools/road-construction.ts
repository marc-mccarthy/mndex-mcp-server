import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import type { Env } from '../env.js';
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
import { DATE } from './meetings.js';
import { dateError, errorResult, failureResult, jsonResult, ToolError } from './result.js';
import { LIVE_SOURCE_INFO, type SourceRef, sourceRef } from './sources.js';

const STATUSES = ['planned', 'pending', 'active', 'completed', 'cancelled'] as const;

export interface RoadConstructionArgs extends NearArgs {
  route?: string;
  words?: string;
  status?: (typeof STATUSES)[number];
  from?: string;
  to?: string;
  limit?: number;
  cursor?: string;
}

export const WZDX_URL = 'https://mn.carsprogram.org/carsapi_v1/api/wzdx';
const SOURCE_ID = 'mndot-wzdx';
const CACHE_SECONDS = 900;

export const roadConstructionInput = fromJsonSchema<RoadConstructionArgs>({
  type: 'object',
  properties: {
    route: { type: 'string', minLength: 1, maxLength: 30, description: 'Road as MnDOT names it, e.g. "I-94", "US 10", "MN 36".' },
    words: {
      type: 'string',
      minLength: 1,
      maxLength: 100,
      description: 'Words that must all appear in the work zone\'s roads, description or types of work, e.g. "bridge".',
    },
    status: {
      type: 'string',
      enum: [...STATUSES],
      description:
        'Work zone status; default every status. A zone the feed gives no status counts as planned before its start, completed after its end, else active.',
    },
    from: { type: 'string', pattern: DATE, description: 'Only work zones still going on or after this date (YYYY-MM-DD).' },
    to: { type: 'string', pattern: DATE, description: 'Only work zones starting on or before this date (YYYY-MM-DD).' },
    ...NEAR_PROPERTIES,
    ...PAGE_PROPERTIES,
  },
  additionalProperties: false,
});

interface Feature {
  id?: string;
  properties?: {
    core_details?: {
      road_names?: string[] | null;
      direction?: string | null;
      description?: string | null;
      update_date?: string | null;
    } | null;
    beginning_milepost?: number | null;
    ending_milepost?: number | null;
    start_date?: string | null;
    end_date?: string | null;
    start_date_accuracy?: string | null;
    end_date_accuracy?: string | null;
    event_status?: string | null;
    vehicle_impact?: string | null;
    types_of_work?: { type_name?: string }[] | null;
  } | null;
  geometry?: { coordinates?: unknown } | null;
}

interface WorkZone {
  id: string;
  road_names: string[];
  direction: string | null;
  description: string | null;
  types_of_work: string[];
  status: string | null;
  vehicle_impact: string | null;
  beginning_milepost: number | null;
  ending_milepost: number | null;
  starts_at: string | null;
  ends_at: string | null;
  start_date_accuracy: string | null;
  end_date_accuracy: string | null;
  updated_at: string | null;
  latitude: number | null;
  longitude: number | null;
  distance_miles?: number;
  source: SourceRef;
}

interface Answer {
  work_zones: WorkZone[];
  total: number;
  feed_updated_at: string | null;
  fetched_at: string;
  next_cursor: string | null;
}

const minnesotaDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' });
const dayOf = (iso: string) => minnesotaDay.format(new Date(iso));

function toWorkZone(feature: Feature, asOf: string): WorkZone | null {
  const props = feature.properties;
  if (!feature.id || !props) return null;
  const core = props.core_details;
  const [first] = geoPoints(feature.geometry?.coordinates);
  const updatedAt = core?.update_date ?? null;
  return {
    id: feature.id,
    road_names: core?.road_names ?? [],
    direction: core?.direction ?? null,
    description: core?.description ?? null,
    types_of_work: (props.types_of_work ?? []).flatMap((work) => (work.type_name ? [work.type_name] : [])),
    status: props.event_status ?? null,
    vehicle_impact: props.vehicle_impact ?? null,
    beginning_milepost: props.beginning_milepost ?? null,
    ending_milepost: props.ending_milepost ?? null,
    starts_at: props.start_date ?? null,
    ends_at: props.end_date ?? null,
    start_date_accuracy: props.start_date_accuracy ?? null,
    end_date_accuracy: props.end_date_accuracy ?? null,
    updated_at: updatedAt,
    latitude: first?.[1] ?? null,
    longitude: first?.[0] ?? null,
    source: sourceRef(SOURCE_ID, null, updatedAt ?? asOf),
  };
}

// About half the feed's zones carry no event_status; a status filter reads theirs from the dates: completed once the
// end has passed, planned before the start, else active. A zone with no status and no start matches no status.
function statusOf(zone: WorkZone, now: number): string | null {
  if (zone.status !== null) return zone.status;
  if (zone.ends_at !== null && Date.parse(zone.ends_at) <= now) return 'completed';
  if (zone.starts_at === null) return null;
  return Date.parse(zone.starts_at) > now ? 'planned' : 'active';
}

function matches(zone: WorkZone, args: RoadConstructionArgs): boolean {
  if (args.status !== undefined && statusOf(zone, Date.now()) !== args.status) return false;
  if (args.route !== undefined && !zone.road_names.some((road) => routeKey(road) === routeKey(args.route as string))) return false;
  if (args.from !== undefined && zone.ends_at !== null && dayOf(zone.ends_at) < args.from) return false;
  if (args.to !== undefined && zone.starts_at !== null && dayOf(zone.starts_at) > args.to) return false;
  return hasAllWords([...zone.road_names, zone.description, ...zone.types_of_work], args.words);
}

const byStart = (a: WorkZone, b: WorkZone) => (a.starts_at ?? '').localeCompare(b.starts_at ?? '') || a.id.localeCompare(b.id);

async function loadAnswer(env: Env, args: RoadConstructionArgs): Promise<Answer> {
  const body = (await fetchLiveJson(env, LIVE_SOURCE_INFO[SOURCE_ID].name, WZDX_URL)) as {
    features?: unknown;
    road_event_feed_info?: { update_date?: string | null } | null;
  };
  if (!Array.isArray(body?.features)) throw new ToolError(`${LIVE_SOURCE_INFO[SOURCE_ID].name} sent no features list`);
  const fetchedAt = new Date().toISOString();
  const feedUpdatedAt = body.road_event_feed_info?.update_date ?? null;
  const zones: WorkZone[] = [];
  for (const feature of body.features as Feature[]) {
    const zone = toWorkZone(feature, feedUpdatedAt ?? fetchedAt);
    if (zone === null || !matches(zone, args)) continue;
    const miles = distanceFrom(args, feature.geometry?.coordinates);
    if (miles === null) continue;
    if (miles !== undefined) zone.distance_miles = miles;
    zones.push(zone);
  }
  const page = livePage(zones.sort(byStart), args.cursor, args.limit);
  return {
    work_zones: page.results,
    total: page.total,
    feed_updated_at: feedUpdatedAt,
    fetched_at: fetchedAt,
    next_cursor: page.next_cursor,
  };
}

export async function roadConstruction(env: Env, args: RoadConstructionArgs): Promise<CallToolResult> {
  if (halfPoint(args)) return errorResult('give latitude and longitude together');
  const badDate = dateError({ from: args.from, to: args.to });
  if (badDate !== null) return errorResult(badDate);
  const key = `road_construction|${JSON.stringify([
    args.route === undefined ? '' : routeKey(args.route),
    wordsKey(args.words),
    args.status ?? null,
    args.from ?? null,
    args.to ?? null,
    args.latitude ?? null,
    args.longitude ?? null,
    args.radius_miles ?? DEFAULT_RADIUS_MILES,
    Number(args.cursor ?? 0),
    args.limit ?? 25,
  ])}`;
  try {
    return jsonResult(await cachedAnswer(env.DB, key, CACHE_SECONDS, () => loadAnswer(env, args)));
  } catch (error) {
    return failureResult('road_construction', error);
  }
}
