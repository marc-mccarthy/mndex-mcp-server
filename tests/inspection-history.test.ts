import { describe, expect, it } from 'vitest';
import { SOURCE_INFO } from '../src/tools/sources.js';
import { callTool, failingDb, type ToolResult } from './bid-rows.js';
import { createTestDb } from './d1.js';

const SOURCE_ID = 'minneapolis-food-inspections';

type Inspection = [
  id: number,
  name: string | null,
  norm: string | null,
  licenseRef: string,
  address: string,
  addressNorm: string,
  statePin: string | null,
  type: string,
  inspectedOn: string | null,
  score: number,
  violationCount: number,
  asOf: string | null,
  removedAt: string | null,
];

const INSPECTIONS: Inspection[] = [
  [
    1,
    'EXAMPLE GRILL LLC',
    'EXAMPLE GRILL',
    'LIC000001',
    '100 EXAMPLE AVE S',
    '100 EXAMPLE AVE S|MINNEAPOLIS',
    '27053-0000000000001',
    'Routine',
    '2026-11-30',
    94,
    2,
    '2026-12-04T08:00:00Z',
    null,
  ],
  [
    2,
    'EXAMPLE GRILL LLC',
    'EXAMPLE GRILL',
    'LIC000001',
    '100 EXAMPLE AVE S',
    '100 EXAMPLE AVE S|MINNEAPOLIS',
    '27053-0000000000001',
    'Follow-Up',
    '2026-12-03',
    100,
    0,
    null,
    null,
  ],
  [
    3,
    'EXAMPLE GRILLE BAR',
    'EXAMPLE GRILLE BAR',
    'LIC000003',
    '300 SAMPLE ST',
    '300 SAMPLE ST|MINNEAPOLIS',
    null,
    'Routine',
    '2026-10-01',
    88,
    1,
    null,
    null,
  ],
  [
    4,
    'SAMPLE TACOS',
    'SAMPLE TACOS',
    'LIC000002',
    '100 EXAMPLE AVE S',
    '100 EXAMPLE AVE S|MINNEAPOLIS',
    '27053-0000000000001',
    'Routine',
    '2025-06-01',
    97,
    0,
    null,
    null,
  ],
  [
    5,
    'EXAMPLE GRILL LLC',
    'EXAMPLE GRILL',
    'LIC000001',
    '100 EXAMPLE AVE S',
    '100 EXAMPLE AVE S|MINNEAPOLIS',
    '27053-0000000000001',
    'Routine',
    null,
    90,
    0,
    null,
    null,
  ],
  [
    6,
    'EXAMPLE GRILL LLC',
    'EXAMPLE GRILL',
    'LIC000001',
    '100 EXAMPLE AVE S',
    '100 EXAMPLE AVE S|MINNEAPOLIS',
    '27053-0000000000001',
    'Routine',
    '2024-01-05',
    80,
    0,
    null,
    '2026-12-01T08:00:00Z',
  ],
  [7, null, null, 'LIC000007', '700 OTHER ST', '700 OTHER ST|MINNEAPOLIS', null, 'Routine', null, 75, 0, null, null],
  [8, null, null, 'LIC000007', '700 OTHER ST', '700 OTHER ST|MINNEAPOLIS', null, 'Routine', null, 70, 0, null, null],
];

const VIOLATIONS = [
  [1, 'MN Rule 0000.0001', 'Keep example food at the right temperature.', 'Priority1', 4, 'Observed', 'Cooler too warm.'],
  [1, 'MN Rule 0000.0002', 'Label example containers.', 'Priority3', 2, 'Corrected', null],
  [3, 'MN Rule 0000.0003', 'Wash example hands.', 'Priority2', 12, 'Observed', 'No soap at the sink.'],
];

async function seeded(): Promise<D1Database> {
  const db = createTestDb();
  for (const [id, name, norm, ref, address, addressNorm, pin, type, on, score, count, asOf, removedAt] of INSPECTIONS) {
    await db
      .prepare(
        `INSERT INTO inspections (id, source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at,
          removed_at, facility_name, facility_name_norm, facility_license_ref, address, address_norm, county_pin, state_pin,
          inspection_type, inspected_on, result, score, violation_count)
        VALUES (?, ?, ?, '2026-12-06T08:00:00Z', ?, 'hash', '2026-12-06T08:00:00Z', '2026-12-06T08:00:00Z', ?, ?, ?, ?, ?, ?, NULL,
          ?, ?, ?, 'Complete', ?, ?)`,
      )
      .bind(id, SOURCE_ID, String(id), asOf, removedAt, name, norm, ref, address, addressNorm, pin, type, on, score, count)
      .run();
  }
  for (const violation of VIOLATIONS) {
    await db
      .prepare(
        `INSERT INTO inspection_violations (source_id, inspection_id, code_item, code_text, priority, points, status, comments)
        VALUES ('${SOURCE_ID}', ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(...violation)
      .run();
  }
  return db;
}

const call = (db: D1Database, args: Record<string, unknown>) => callTool(db, 'mndex_inspection_history', args);

function body(result: ToolResult) {
  const [content] = result.content as { type: string; text: string }[];
  return JSON.parse(content.text) as { notice?: string; inspections: Record<string, unknown>[]; next_cursor: string | null };
}

const dates = (result: ToolResult) => body(result).inspections.map((inspection) => inspection.inspected_on);
const names = (result: ToolResult) => body(result).inspections.map((inspection) => inspection.facility_name);
const errorText = (result: ToolResult) => (result.content as { text: string }[])[0].text;

describe('mndex_inspection_history', () => {
  it('lists a facility license number newest first, undated last, with violations and source, leaving removed rows out', async () => {
    const result = await call(await seeded(), { license_ref: 'lic000001' });
    expect(result.isError).toBeFalsy();
    const { notice, inspections, next_cursor } = body(result);
    expect(notice).toBeUndefined();
    expect(next_cursor).toBeNull();
    expect(inspections.map((inspection) => inspection.inspected_on)).toEqual(['2026-12-03', '2026-11-30', null]);
    expect(inspections[1]).toEqual({
      facility_name: 'EXAMPLE GRILL LLC',
      facility_license_ref: 'LIC000001',
      address: '100 EXAMPLE AVE S',
      state_pin: '27053-0000000000001',
      inspection_type: 'Routine',
      inspected_on: '2026-11-30',
      result: 'Complete',
      score: 94,
      violation_count: 2,
      violations: [
        {
          code_item: 'MN Rule 0000.0001',
          code_text: 'Keep example food at the right temperature.',
          priority: 'Priority1',
          points: 4,
          status: 'Observed',
          comments: 'Cooler too warm.',
        },
        {
          code_item: 'MN Rule 0000.0002',
          code_text: 'Label example containers.',
          priority: 'Priority3',
          points: 2,
          status: 'Corrected',
          comments: null,
        },
      ],
      source: { id: SOURCE_ID, name: SOURCE_INFO[SOURCE_ID].name, link: SOURCE_INFO[SOURCE_ID].url, as_of: '2026-12-04T08:00:00Z' },
    });
    expect(inspections[0]).toMatchObject({ violations: [], source: { as_of: '2026-12-06T08:00:00Z' } });
  });

  it('matches a name by its whole first words, as possible matches', async () => {
    const db = await seeded();
    const grill = await call(db, { name: 'Example Grill' });
    expect(body(grill).notice).toMatch(/possible matches/);
    expect(names(grill)).toEqual(['EXAMPLE GRILL LLC', 'EXAMPLE GRILL LLC', 'EXAMPLE GRILL LLC']);
    expect(names(await call(db, { name: 'example' }))).toEqual([
      'EXAMPLE GRILL LLC',
      'EXAMPLE GRILL LLC',
      'EXAMPLE GRILLE BAR',
      'EXAMPLE GRILL LLC',
    ]);
  });

  it('finds every facility at an address or parcel, and narrows by date', async () => {
    const db = await seeded();
    const address = await call(db, { address: '100 Example Avenue South', city: 'minneapolis' });
    expect(body(address).notice).toMatch(/possible matches/);
    expect(names(address)).toEqual(['EXAMPLE GRILL LLC', 'EXAMPLE GRILL LLC', 'SAMPLE TACOS', 'EXAMPLE GRILL LLC']);
    const parcel = await call(db, { state_pin: '27053-0000000000001', since: '2026-01-01' });
    expect(body(parcel).notice).toBeUndefined();
    expect(dates(parcel)).toEqual(['2026-12-03', '2026-11-30']);
    expect(dates(await call(db, { name: 'Sample Tacos', license_ref: 'LIC000001' }))).toEqual([]);
  });

  it('pages with next_cursor, through undated inspections', async () => {
    const db = await seeded();
    const first = await call(db, { address: '100 Example Ave S', city: 'Minneapolis', limit: 2 });
    expect(dates(first)).toEqual(['2026-12-03', '2026-11-30']);
    expect(body(first).next_cursor).toBe('2026-11-30|1');
    const second = await call(db, { address: '100 Example Ave S', city: 'Minneapolis', limit: 2, cursor: '2026-11-30|1' });
    expect(names(second)).toEqual(['SAMPLE TACOS', 'EXAMPLE GRILL LLC']);
    expect(dates(second)).toEqual(['2025-06-01', null]);
    expect(body(second).next_cursor).toBeNull();

    const undated = await call(db, { license_ref: 'LIC000007', limit: 1 });
    expect(body(undated).inspections).toMatchObject([{ facility_name: null, inspected_on: null, score: 70 }]);
    expect(body(undated).next_cursor).toBe('|8');
    expect(body(await call(db, { license_ref: 'LIC000007', cursor: '|8' })).inspections).toMatchObject([{ score: 75 }]);
  });

  it('refuses unclear input and reports a database failure', async () => {
    const db = await seeded();
    const refusal = async (args: Record<string, unknown>) => {
      const result = await call(db, args);
      expect(result.isError).toBe(true);
      return errorText(result);
    };
    expect(await refusal({})).toBe('give at least one of name, license_ref, address or state_pin');
    expect(await refusal({ since: '2026-01-01' })).toBe('give at least one of name, license_ref, address or state_pin');
    expect(await refusal({ address: '100 Example Ave S' })).toBe('address and city go together');
    expect(await refusal({ state_pin: '27053-1', city: 'Minneapolis' })).toBe('address and city go together');
    expect(await refusal({ name: '--' })).toBe('name has no letters or digits');
    expect(await refusal({ address: '#', city: 'Minneapolis' })).toBe('address or city has no letters or digits');
    expect(await refusal({ license_ref: 'LIC1', cursor: 'page-2' })).toBe('cursor is not a next_cursor from this tool');
    const failed = await call(failingDb(new Error('D1 unavailable')), { license_ref: 'LIC1' });
    expect(failed.isError).toBe(true);
    expect(errorText(failed)).toBe('The database could not answer; try again shortly.');
  });
});
