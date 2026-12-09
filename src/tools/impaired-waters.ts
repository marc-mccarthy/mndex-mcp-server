import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import type { Env } from '../env.js';
import { cachedAnswer, fetchLiveJson, type LivePage, livePage, PAGE_PROPERTIES, wordsKey } from './live.js';
import { errorResult, failureResult, jsonResult, ToolError } from './result.js';
import { LIVE_SOURCE_INFO, type SourceRef, sourceRef } from './sources.js';

const TYPES = ['lake', 'stream'] as const;
type WaterType = (typeof TYPES)[number];

export interface ImpairedWatersArgs {
  name?: string;
  county?: string;
  auid?: string;
  impairment?: string;
  type?: WaterType;
  limit?: number;
  cursor?: string;
}

const SOURCE = 'mpca-impaired-waters';
const SERVICE_URL = 'https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_pca/env_impaired_water_2024/FeatureServer';
export const LAYER_URLS: Record<WaterType, string> = {
  lake: `${SERVICE_URL}/13/query`,
  stream: `${SERVICE_URL}/7/query`,
};
// The date EPA approved the 2024 list (metadata.pdf).
const LIST_AS_OF = '2024-04-25';
const CACHE_SECONDS = 86_400;
const TEXT = "^[A-Za-z0-9 .,;'-]*[A-Za-z0-9][A-Za-z0-9 .,;'-]*$";

export const DISCLAIMER =
  'NOTICE: The Geographic Information System (GIS) Data to which this notice is attached are made available pursuant to the Minnesota Government Data Practices Act (Minnesota Statutes Chapter 13). THE GIS DATA ARE PROVIDED TO YOU AS IS AND WITHOUT ANY WARRANTY AS TO THEIR PERFORMANCE, MERCHANTABILITY, OR FITNESS FOR ANY PARTICULAR PURPOSE. The GIS Data were developed by the Minnesota Pollution Control Agency for its own internal business purposes. The Minnesota Pollution Control Agency does not represent or warrant that the GIS Data or the data documentation are error-free, complete, current, or accurate. You are responsible for any consequences resulting from your use of the GIS Data or your reliance on the GIS Data. You should consult the data documentation for this particular GIS Data to determine the limitations of the GIS Data and the precision with which the GIS Data may depict distance, direction, location, or other geographic features. If you transmit or provide the GIS Data (or any portion of it) to another user, the GIS Data must include a copy of this disclaimer.';

const text = (description: string) => ({ type: 'string', minLength: 1, maxLength: 60, pattern: TEXT, description });

export const impairedWatersInput = fromJsonSchema<ImpairedWatersArgs>({
  type: 'object',
  properties: {
    name: text(
      'Words that must all appear in the water\'s name, e.g. "minnetonka" or "minnehaha creek"; "lake" is ignored beside other words.',
    ),
    county: text('County the water lies in, e.g. "Hennepin".'),
    auid: {
      type: 'string',
      pattern: '^[0-9A-Za-z-]{2,16}$',
      description:
        'Assessment unit id: a DNR lake id such as "27-0133-01" (an id ending in -00, such as "27-0133-00", finds every bay of the lake), or a stream reach such as "07010206-539".',
    },
    impairment: text('Words in the impairment list, e.g. "mercury", "Hg-F", "nutrients", "E. coli", "chloride", "PFOS".'),
    type: { type: 'string', enum: [...TYPES], description: 'Lakes or streams; default both.' },
    ...PAGE_PROPERTIES,
  },
  additionalProperties: false,
});

type Attributes = Record<string, string | number | null | undefined>;

// Each pollutant's first-listed-year column and its affected-use column, as the 2024 lake and stream layers name them.
const POLLUTANT_FIELDS: [string, string][] = [
  ['ace', 'ace_du'],
  ['al', 'al_du'],
  ['ammonia', 'amm_du'],
  ['arsenic', 'arsenic_du'],
  ['chloride', 'chlor_du'],
  ['clpyr', 'clpyr_du'],
  ['ddt', 'ddt_du'],
  ['dieldrin', 'dieldr_du'],
  ['dioxin', 'dioxin_du'],
  ['do_', 'do_du'],
  ['e_coli', 'e_coli_du'],
  ['fc', 'fc_du'],
  ['fishesbio', 'fishes_du'],
  ['hg_f', 'hg_f_du'],
  ['hg_w', 'hg_w_du'],
  ['invertbio', 'invert_du'],
  ['nitrates', 'nitrate_du'],
  ['nutrients', 'nutri_du'],
  ['pcb_f', 'pcb_f_du'],
  ['pcb_w', 'pcb_w_du'],
  ['pfos_f', 'pfos_f_du'],
  ['pfos_w', 'pfos_w_du'],
  ['ph', 'ph_du'],
  ['sulfate', 'sulfate_du'],
  ['temp', 'temp_du'],
  ['toxaphene', 'toxaph_du'],
  ['tss', 'tss_du'],
  ['turbidity', 'turbid_du'],
];

interface Listing {
  code: string;
  first_listed: number;
  affected_use: string | null;
}

interface ImpairedWater {
  auid: string | null;
  type: WaterType;
  name: string | null;
  location: string | null;
  county: string | null;
  category: string | null;
  category_description: string | null;
  use_class: string | null;
  area_acres?: number | null;
  length_miles?: number | null;
  impairments: string[];
  new_in_2024: string[];
  tmdl_approved: string[];
  tmdl_needed: string[];
  affected_uses: string[];
  listings: Listing[];
  watershed: string | null;
  huc_8: string | null;
  basin: string | null;
  indian_reservation: string | null;
  source: SourceRef;
}

interface Answer extends LivePage<ImpairedWater> {
  disclaimer: string;
  fetched_at: string;
}

// MPCA writes the string "None" for an empty text field.
const str = (value: unknown) => (typeof value === 'string' && value.trim() !== '' && value.trim() !== 'None' ? value.trim() : null);
const num = (value: unknown) => (typeof value === 'number' ? value : null);
const list = (value: unknown, separator: RegExp) =>
  str(value)
    ?.split(separator)
    .map((part) => part.trim())
    .filter(Boolean) ?? [];
const sqlText = (value: string) => value.toUpperCase().replace(/'/g, "''");
const words = (value: string | undefined) => (value === undefined ? [] : wordsKey(value).split(' '));
const countyKey = (value: string | undefined) => wordsKey(value).replace(/ county$/, '');

// MPCA names many lake units without the word ("Halsteds Bay" of Lake Minnetonka), so "lake" counts only alone.
function nameWords(value: string | undefined): string[] {
  const all = words(value);
  const rest = all.filter((word) => word !== 'lake');
  return rest.length > 0 ? rest : all;
}

// A DNR lake id ending in -00 names the whole lake; MPCA lists a large lake by its bays (27-0133-01 to 27-0133-15).
const auidClause = (auid: string) =>
  /-00$/.test(auid) ? `UPPER(auid) LIKE '${sqlText(auid.slice(0, -2))}%'` : `UPPER(auid) = '${sqlText(auid)}'`;

function where(args: ImpairedWatersArgs): string {
  const clauses: string[] = [];
  for (const word of nameWords(args.name)) clauses.push(`UPPER(name) LIKE '%${sqlText(word)}%'`);
  if (args.county !== undefined) clauses.push(`UPPER(county) LIKE '%${sqlText(countyKey(args.county))}%'`);
  if (args.auid !== undefined) clauses.push(auidClause(args.auid));
  for (const word of words(args.impairment)) clauses.push(`UPPER(imp_param) LIKE '%${sqlText(word)}%'`);
  return clauses.join(' AND ');
}

function toWater(type: WaterType, a: Attributes): ImpairedWater {
  const listings: Listing[] = [];
  for (const [yearField, useField] of POLLUTANT_FIELDS) {
    const year = num(a[yearField]);
    if (year !== null) listings.push({ code: yearField, first_listed: year, affected_use: str(a[useField]) });
  }
  return {
    auid: str(a.auid),
    type,
    name: str(a.name),
    location: str(a.reach_desc),
    county: str(a.county),
    category: str(a.cat),
    category_description: str(a.cat_desc),
    use_class: str(a.use_class),
    ...(type === 'lake' ? { area_acres: num(a.area_acres) } : { length_miles: num(a.length_miles) }),
    impairments: list(a.imp_param, /;/),
    new_in_2024: list(a.new_impair, /;/),
    tmdl_approved: list(a.approved, /;/),
    tmdl_needed: list(a.needs_pln, /;/),
    affected_uses: list(a.affected_u, /,/),
    listings,
    watershed: str(a.huc_8_name),
    huc_8: str(a.huc_8),
    basin: str(a.basin),
    indian_reservation: str(a.indian_reservation),
    source: sourceRef(SOURCE, null, LIST_AS_OF),
  };
}

async function queryLayer(env: Env, type: WaterType, whereClause: string): Promise<ImpairedWater[]> {
  const name = LIVE_SOURCE_INFO[SOURCE].name;
  const params = new URLSearchParams({
    f: 'json',
    where: whereClause,
    outFields: '*',
    returnGeometry: 'false',
    orderByFields: 'name,auid',
  });
  const body = (await fetchLiveJson(env, name, `${LAYER_URLS[type]}?${params}`)) as {
    features?: unknown;
    exceededTransferLimit?: boolean;
    error?: { message?: string };
  } | null;
  if (body?.error) throw new ToolError(`${name} refused the query: ${body.error.message ?? 'no message'}`);
  if (!Array.isArray(body?.features)) throw new ToolError(`${name} sent no features list`);
  if (body.exceededTransferLimit) throw new ToolError('too many waters match; narrow the search by name, county or impairment');
  return (body.features as { attributes?: Attributes | null }[]).map((feature) => toWater(type, feature.attributes ?? {}));
}

interface Matches {
  waters: ImpairedWater[];
  fetched_at: string;
}

async function loadMatches(env: Env, args: ImpairedWatersArgs): Promise<Matches> {
  const types = args.type === undefined ? TYPES : [args.type];
  const whereClause = where(args);
  const layers = await Promise.all(types.map((type) => queryLayer(env, type, whereClause)));
  const waters = layers.flat().sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '') || (a.auid ?? '').localeCompare(b.auid ?? ''));
  return { waters, fetched_at: new Date().toISOString() };
}

export async function impairedWaters(env: Env, args: ImpairedWatersArgs): Promise<CallToolResult> {
  if ([args.name, args.county, args.auid, args.impairment].every((value) => value === undefined)) {
    return errorResult('give at least one of name, county, auid or impairment');
  }
  const key = `impaired_waters|${JSON.stringify([
    wordsKey(args.name),
    countyKey(args.county),
    args.auid?.toUpperCase() ?? null,
    wordsKey(args.impairment),
    args.type ?? null,
  ])}`;
  try {
    const matches = await cachedAnswer(env.DB, key, CACHE_SECONDS, () => loadMatches(env, args));
    const answer: Answer = { ...livePage(matches.waters, args.cursor, args.limit), disclaimer: DISCLAIMER, fetched_at: matches.fetched_at };
    return jsonResult(answer);
  } catch (error) {
    return failureResult('impaired_waters', error);
  }
}
