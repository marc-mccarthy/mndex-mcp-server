import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import type { Env } from '../env.js';
import {
  cachedAnswer,
  DEFAULT_RADIUS_MILES,
  distanceFrom,
  fetchLiveJson,
  halfPoint,
  NEAR_PROPERTIES,
  type NearArgs,
  wordsKey,
} from './live.js';
import { errorMessage, errorResult, jsonResult } from './result.js';
import { LIVE_SOURCE_INFO, type SourceRef, sourceRef } from './sources.js';

const TYPES = ['public', 'nonpublic'] as const;

export interface SchoolInfoArgs extends NearArgs {
  name?: string;
  city?: string;
  county?: string;
  district?: string;
  type?: (typeof TYPES)[number];
  limit?: number;
  cursor?: string;
}

const MDE_BASE = 'https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mde';
export const PROGRAM_LOCATIONS_URL = `${MDE_BASE}/struc_school_program_locs/FeatureServer/0/query`;
export const DISTRICTS_URL = `${MDE_BASE}/bdry_school_district_boundaries/FeatureServer/0/query`;
export const ATTENDANCE_AREAS_URL = `${MDE_BASE}/bdry_school_attendance_areas/FeatureServer/0/query`;
export const NCES_SCHOOLS_URL =
  'https://services1.arcgis.com/Ua5sjt3LWTPigjyD/ArcGIS/rest/services/School_Characteristics_Current/FeatureServer/1/query';
const MDE = 'mde-schools';
const NCES = 'nces-ccd';
const CACHE_SECONDS = 86_400;
const TEXT = "^[A-Za-z0-9 .'-]+$";

const text = (description: string) => ({ type: 'string', minLength: 1, maxLength: 60, pattern: TEXT, description });

export const schoolInfoInput = fromJsonSchema<SchoolInfoArgs>({
  type: 'object',
  properties: {
    name: text('Words that must all appear in the school\'s name, e.g. "lake elementary".'),
    city: text('City in the school\'s address, e.g. "Minneapolis".'),
    county: text('County the school is in, e.g. "Hennepin".'),
    district: text('Words in the name of the district the school sits in, e.g. "Anoka".'),
    type: { type: 'string', enum: [...TYPES], description: 'Public (district and charter) or nonpublic schools; default both.' },
    ...NEAR_PROPERTIES,
    limit: { type: 'integer', minimum: 1, maximum: 50, default: 20, description: 'Schools per page.' },
    cursor: { type: 'string', pattern: '^\\d{1,4}$', description: 'next_cursor from the previous page.' },
  },
  additionalProperties: false,
});

type Attributes = Record<string, string | number | null | undefined>;

interface Feature {
  attributes?: Attributes | null;
  geometry?: { x?: number; y?: number } | null;
}

interface Enrollment {
  survey_year: string | null;
  district_name: string | null;
  level: string | null;
  school_type: string | null;
  charter: boolean | null;
  status: string | null;
  locale: string | null;
  phone: string | null;
  students: number | null;
  by_grade: Record<string, number>;
  by_race: Record<string, number | null>;
  teachers_fte: number | null;
  student_teacher_ratio: number | null;
  free_lunch: number | null;
  reduced_lunch: number | null;
  free_or_reduced_lunch: number | null;
  source: SourceRef;
}

interface School {
  id: string | null;
  name: string | null;
  address: string | null;
  type: string | null;
  grades: string | null;
  magnet: boolean;
  district: string | null;
  county: string | null;
  county_fips: string | null;
  website: string | null;
  school_year: string | null;
  nces_id: string | null;
  latitude: number | null;
  longitude: number | null;
  distance_miles?: number;
  enrollment: Enrollment | null;
  source: SourceRef;
}

interface Serving {
  district: { name: string | null; id: string | null; website: string | null } | null;
  attendance_area: { district: string | null; elementary: AreaSchool; middle: AreaSchool; high: AreaSchool } | null;
}

type AreaSchool = { name: string; more_than_one: boolean } | null;

interface Answer {
  schools: School[];
  serving?: Serving;
  fetched_at: string;
  next_cursor: string | null;
}

const str = (value: unknown) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
// NCES codes missing, not applicable and suppressed counts as negative numbers.
const count = (value: unknown) => (typeof value === 'number' && value >= 0 ? value : null);
const sqlText = (value: string) => value.toUpperCase().replace(/'/g, "''");
const wordList = (value: string | undefined) => (value === undefined ? [] : wordsKey(value).split(' '));
const NCES_ID = /^\d{12}$/;
const GRADES = ['PK', 'KG', 'G01', 'G02', 'G03', 'G04', 'G05', 'G06', 'G07', 'G08', 'G09', 'G10', 'G11', 'G12', 'G13', 'UG', 'AE'];
const RACES = {
  american_indian: 'AM',
  asian: 'AS_',
  black: 'BL',
  hispanic: 'HI',
  pacific_islander: 'HP',
  two_or_more: 'TR',
  white: 'WH',
} as const;

async function queryLayer(env: Env, sourceId: string, url: string, params: Record<string, string>): Promise<Feature[]> {
  const name = LIVE_SOURCE_INFO[sourceId].name;
  const body = (await fetchLiveJson(env, name, `${url}?${new URLSearchParams({ f: 'json', ...params })}`)) as {
    features?: unknown;
    error?: { message?: string };
  } | null;
  if (body?.error) throw new Error(`${name} refused the query: ${body.error.message ?? 'no message'}`);
  if (!Array.isArray(body?.features)) throw new Error(`${name} sent no features list`);
  return body.features as Feature[];
}

function schoolWhere(args: SchoolInfoArgs): string {
  const clauses = ['1=1'];
  for (const word of wordList(args.name)) {
    const like = `LIKE '%${sqlText(word)}%'`;
    clauses.push(`(UPPER(gisname) ${like} OR UPPER(mdename) ${like})`);
  }
  if (args.city !== undefined) clauses.push(`UPPER(gisaddr) LIKE '%, ${sqlText(wordsKey(args.city))}, MN%'`);
  if (args.county !== undefined) clauses.push(`UPPER(countyname) = '${sqlText(wordsKey(args.county).replace(/ county$/, ''))}'`);
  for (const word of wordList(args.district)) clauses.push(`UPPER(locdistname) LIKE '%${sqlText(word)}%'`);
  if (args.type !== undefined) clauses.push(`pubpriv = '${args.type === 'public' ? 'Public' : 'Private or Nonpublic'}'`);
  return clauses.join(' AND ');
}

function pointParams(args: SchoolInfoArgs): Record<string, string> {
  return {
    geometry: `${args.longitude},${args.latitude}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
  };
}

const near = (args: SchoolInfoArgs) => args.latitude !== undefined && args.longitude !== undefined;

function toEnrollment(a: Attributes): Enrollment {
  const byGrade: Record<string, number> = {};
  for (const grade of GRADES) {
    const value = count(a[grade]);
    if (value !== null) byGrade[grade] = value;
  }
  const byRace = Object.fromEntries(Object.entries(RACES).map(([race, field]) => [race, count(a[field])]));
  const charter = str(a.CHARTER_TEXT);
  return {
    survey_year: str(a.SURVYEAR),
    district_name: str(a.LEA_NAME),
    level: str(a.SCHOOL_LEVEL),
    school_type: str(a.SCHOOL_TYPE_TEXT),
    charter: charter === 'Yes' ? true : charter === 'No' ? false : null,
    status: str(a.SY_STATUS_TEXT),
    locale: str(a.ULOCALE),
    phone: str(a.PHONE),
    students: count(a.MEMBER),
    by_grade: byGrade,
    by_race: byRace,
    teachers_fte: count(a.FTE),
    student_teacher_ratio: count(a.STUTERATIO),
    free_lunch: count(a.FRELCH),
    reduced_lunch: count(a.REDLCH),
    free_or_reduced_lunch: count(a.TOTFRL),
    source: sourceRef(NCES, null, str(a.SURVYEAR) ?? 'unknown'),
  };
}

function toSchool(feature: Feature, args: SchoolInfoArgs, enrollment: Map<string, Enrollment>, fetchedAt: string): School {
  const a = feature.attributes ?? {};
  const fedId = str(a.fed_schnum);
  const ncesId = fedId !== null && NCES_ID.test(fedId) ? fedId : null;
  const website = str(a.web_url);
  const updated = typeof a.updatedt === 'number' ? new Date(a.updatedt).toISOString() : fetchedAt;
  const x = feature.geometry?.x;
  const y = feature.geometry?.y;
  const school: School = {
    id: str(a.formid),
    name: str(a.mdename) ?? str(a.gisname),
    address: str(a.gisaddr),
    type: str(a.pubpriv),
    grades: str(a.graderange),
    magnet: str(a.magnet) === 'YES',
    district: str(a.locdistname),
    county: str(a.countyname),
    county_fips: str(a.countycode),
    website: website === 'NA' ? null : website,
    school_year: str(a.year),
    nces_id: ncesId,
    latitude: typeof y === 'number' ? y : null,
    longitude: typeof x === 'number' ? x : null,
    enrollment: ncesId === null ? null : (enrollment.get(ncesId) ?? null),
    source: sourceRef(MDE, null, updated),
  };
  if (near(args) && typeof x === 'number' && typeof y === 'number') {
    school.distance_miles = distanceFrom({ ...args, radius_miles: Number.POSITIVE_INFINITY }, [x, y]) as number;
  }
  return school;
}

async function loadEnrollment(env: Env, features: Feature[]): Promise<Map<string, Enrollment>> {
  const ids = [
    ...new Set(features.map((f) => str(f.attributes?.fed_schnum)).filter((id): id is string => id !== null && NCES_ID.test(id))),
  ];
  const byId = new Map<string, Enrollment>();
  if (ids.length === 0) return byId;
  const rows = await queryLayer(env, NCES, NCES_SCHOOLS_URL, {
    where: `NCESSCH IN (${ids.map((id) => `'${id}'`).join(',')})`,
    outFields: '*',
    returnGeometry: 'false',
  });
  for (const row of rows) {
    const id = str(row.attributes?.NCESSCH);
    if (id !== null && row.attributes) byId.set(id, toEnrollment(row.attributes));
  }
  return byId;
}

function areaSchool(a: Attributes, level: string): AreaSchool {
  const name = str(a[`${level}_name`]);
  return name === null ? null : { name, more_than_one: str(a[`${level}_multi`]) === 'Y' };
}

async function loadServing(env: Env, args: SchoolInfoArgs): Promise<Serving> {
  const params = { ...pointParams(args), outFields: '*', returnGeometry: 'false' };
  const [districts, areas] = await Promise.all([
    queryLayer(env, MDE, DISTRICTS_URL, params),
    queryLayer(env, MDE, ATTENDANCE_AREAS_URL, params),
  ]);
  const district = districts[0]?.attributes;
  const area = areas[0]?.attributes;
  const website = str(district?.web_url);
  return {
    district: district ? { name: str(district.prefname), id: str(district.formid), website: website === 'NA' ? null : website } : null,
    attendance_area: area
      ? {
          district: str(area.sdprefname),
          elementary: areaSchool(area, 'elem'),
          middle: areaSchool(area, 'midd'),
          high: areaSchool(area, 'high'),
        }
      : null,
  };
}

async function loadAnswer(env: Env, args: SchoolInfoArgs): Promise<Answer> {
  const offset = Number(args.cursor ?? 0);
  const limit = args.limit ?? 20;
  const params: Record<string, string> = {
    where: schoolWhere(args),
    outFields: '*',
    returnGeometry: 'true',
    outSR: '4326',
    orderByFields: 'gisname,objectid',
    resultOffset: String(offset),
    resultRecordCount: String(limit + 1),
  };
  if (near(args)) {
    Object.assign(params, pointParams(args), {
      distance: String(args.radius_miles ?? DEFAULT_RADIUS_MILES),
      units: 'esriSRUnit_StatuteMile',
    });
  }
  const [features, serving] = await Promise.all([
    queryLayer(env, MDE, PROGRAM_LOCATIONS_URL, params),
    near(args) ? loadServing(env, args) : undefined,
  ]);
  const page = features.slice(0, limit);
  const enrollment = await loadEnrollment(env, page);
  const fetchedAt = new Date().toISOString();
  return {
    schools: page.map((feature) => toSchool(feature, args, enrollment, fetchedAt)),
    ...(serving === undefined ? {} : { serving }),
    fetched_at: fetchedAt,
    next_cursor: features.length > limit ? String(offset + limit) : null,
  };
}

export async function schoolInfo(env: Env, args: SchoolInfoArgs): Promise<CallToolResult> {
  if (halfPoint(args)) return errorResult('give latitude and longitude together');
  const key = `school_info|${JSON.stringify([
    wordsKey(args.name),
    wordsKey(args.city),
    wordsKey(args.county),
    wordsKey(args.district),
    args.type ?? null,
    args.latitude ?? null,
    args.longitude ?? null,
    near(args) ? (args.radius_miles ?? DEFAULT_RADIUS_MILES) : null,
    Number(args.cursor ?? 0),
    args.limit ?? 20,
  ])}`;
  try {
    return jsonResult(await cachedAnswer(env.DB, key, CACHE_SECONDS, () => loadAnswer(env, args)));
  } catch (error) {
    return errorResult(`school_info failed: ${errorMessage(error)}`);
  }
}
