import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import type { Env } from '../env.js';
import { cachedAnswer, fetchLiveJson, routeKey } from './live.js';
import { failureResult, jsonResult, ToolError } from './result.js';
import { LIVE_SOURCE_INFO, type SourceRef, sourceRef } from './sources.js';

export interface TransitDeparturesArgs {
  stop_id: number;
  route?: string;
  limit?: number;
}

export const NEXTRIP_URL = 'https://svc.metrotransit.org/nextrip';
const SOURCE_ID = 'metro-transit';
const CACHE_SECONDS = 30;

export const transitDeparturesInput = fromJsonSchema<TransitDeparturesArgs>({
  type: 'object',
  properties: {
    stop_id: {
      type: 'integer',
      minimum: 1,
      maximum: 99_999_999,
      description: 'NexTrip stop number, shown on the stop sign and on metrotransit.org, e.g. 56026.',
    },
    route: {
      type: 'string',
      minLength: 1,
      maxLength: 20,
      description: 'Only this route, by number or name, e.g. "21", "Green" or "Green Line".',
    },
    limit: { type: 'integer', minimum: 1, maximum: 50, default: 20, description: "Departures to return, in NexTrip's order." },
  },
  required: ['stop_id'],
  additionalProperties: false,
});

interface NexTripDeparture {
  actual?: boolean;
  trip_id?: string | null;
  departure_text?: string | null;
  departure_time?: number | null;
  description?: string | null;
  gate?: string | null;
  terminal?: string | null;
  route_id?: string | null;
  route_short_name?: string | null;
  direction_text?: string | null;
  agency_id?: number | null;
}

interface NexTripStop {
  stop_id?: number;
  latitude?: number | null;
  longitude?: number | null;
  description?: string | null;
}

interface Departure {
  route: string | null;
  route_id: string | null;
  direction: string | null;
  destination: string | null;
  departs_at: string | null;
  departure_text: string | null;
  real_time: boolean;
  gate: string | null;
  terminal: string | null;
  agency_id: number | null;
  trip_id: string | null;
}

interface Answer {
  stop: { stop_id: number; description: string | null; latitude: number | null; longitude: number | null } | null;
  alerts: { text: string | null; stop_closed: boolean }[];
  departures: Departure[];
  fetched_at: string;
  source: SourceRef;
}

function toDeparture(d: NexTripDeparture): Departure {
  return {
    route: d.route_short_name ?? null,
    route_id: d.route_id ?? null,
    direction: d.direction_text ?? null,
    destination: d.description ?? null,
    departs_at: typeof d.departure_time === 'number' ? new Date(d.departure_time * 1000).toISOString() : null,
    departure_text: d.departure_text ?? null,
    real_time: d.actual === true,
    gate: d.gate ?? null,
    terminal: d.terminal ?? null,
    agency_id: d.agency_id ?? null,
    trip_id: d.trip_id ?? null,
  };
}

// NexTrip names the Green Line "Green", so a trailing "Line" and a leading "Route" are dropped before comparing.
const transitRouteKey = (route: string) =>
  routeKey(
    route
      .trim()
      .replace(/^route\s+/i, '')
      .replace(/\s+line$/i, ''),
  );

const onRoute = (d: Departure, route: string | undefined) =>
  route === undefined || [d.route, d.route_id].some((value) => value !== null && transitRouteKey(value) === transitRouteKey(route));

async function loadAnswer(env: Env, args: TransitDeparturesArgs): Promise<Answer> {
  const name = LIVE_SOURCE_INFO[SOURCE_ID].name;
  const body = (await fetchLiveJson(env, name, `${NEXTRIP_URL}/${args.stop_id}`)) as {
    stops?: NexTripStop[] | null;
    alerts?: { stop_closed?: boolean; alert_text?: string | null }[] | null;
    departures?: unknown;
  } | null;
  if (!Array.isArray(body?.departures)) throw new ToolError(`${name} sent no departures list`);
  const fetchedAt = new Date().toISOString();
  const [stop] = body.stops ?? [];
  return {
    stop: stop
      ? {
          stop_id: stop.stop_id ?? args.stop_id,
          description: stop.description ?? null,
          latitude: stop.latitude ?? null,
          longitude: stop.longitude ?? null,
        }
      : null,
    alerts: (body.alerts ?? []).map((alert) => ({ text: alert.alert_text ?? null, stop_closed: alert.stop_closed === true })),
    departures: (body.departures as NexTripDeparture[])
      .map(toDeparture)
      .filter((d) => onRoute(d, args.route))
      .slice(0, args.limit ?? 20),
    fetched_at: fetchedAt,
    source: sourceRef(SOURCE_ID, null, fetchedAt),
  };
}

export async function transitDepartures(env: Env, args: TransitDeparturesArgs): Promise<CallToolResult> {
  const key = `transit_departures|${JSON.stringify([args.stop_id, args.route === undefined ? '' : transitRouteKey(args.route), args.limit ?? 20])}`;
  try {
    return jsonResult(await cachedAnswer(env.DB, key, CACHE_SECONDS, () => loadAnswer(env, args)));
  } catch (error) {
    return failureResult('transit_departures', error);
  }
}
