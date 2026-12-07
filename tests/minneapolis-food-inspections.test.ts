import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import {
  ingestMinneapolisFoodInspections,
  LAYER_URL,
  minneapolisFoodInspections,
  pageInspections,
  toInspection,
} from '../src/ingest/minneapolis-food-inspections.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

type Attributes = Record<string, string | number | null>;
type Rows = Parameters<typeof toInspection>[0];

const FIXTURE: { features: { attributes: Attributes }[] } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'minneapolis-food-inspections.json'), 'utf8'),
);
const NOW = '2026-12-06T15:00:00Z';
const NEXT_DAY = '2026-12-07T15:00:00Z';
const NEXT_MONTH = '2027-01-06T15:00:00Z';
const EDIT_DATE = 1796566054370;

function row(shape: number, overrides: Attributes = {}): Attributes {
  return { ...FIXTURE.features[shape].attributes, ...overrides };
}

// One inspection: a header row plus `violations` violation rows.
function inspection(id: number, violations = 0): Attributes[] {
  const rows = [row(0, { InspectionIDNumber: id })];
  for (let index = 0; index < violations; index += 1)
    rows.push(row(1, { InspectionIDNumber: id, ViolationIDNumber: id * 10 + index, FoodCodeItem: `Rule ${index}` }));
  return rows;
}

const order = (a: Attributes, b: Attributes) =>
  (a.InspectionIDNumber as number) - (b.InspectionIDNumber as number) || (a.ViolationIDNumber as number) - (b.ViolationIDNumber as number);

function fakeLayer(features: Attributes[]) {
  const layer = { features, editDate: EDIT_DATE as number | null, requests: [] as string[], pageRows: 2000, flag: true };
  const fetch: SourceFetch = async (url) => {
    layer.requests.push(url);
    if (url === `${LAYER_URL}?f=json`) return Response.json({ editingInfo: { dataLastEditDate: layer.editDate } });
    expect(url.startsWith(`${LAYER_URL}/query?`)).toBe(true);
    const where = new URL(url).searchParams.get('where') as string;
    const after = Number((/InspectionIDNumber > (\d+)$/.exec(where) as RegExpExecArray)[1]);
    const rest = layer.features.filter((f) => (f.InspectionIDNumber as number) > after).sort(order);
    return Response.json({
      features: rest.slice(0, layer.pageRows).map((attributes) => ({ attributes })),
      exceededTransferLimit: layer.flag && rest.length > layer.pageRows,
    });
  };
  return Object.assign(layer, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, now: string, cursor: string | null, queriesLeft = 900): IngestContext {
  return { db, fetch, now, cursor, firstLoad: cursor === null, budget: { deadline: Date.now() + 60_000, queriesLeft } };
}

async function rows<T = Record<string, unknown>>(db: D1Database, sql: string): Promise<T[]> {
  return (await db.prepare(sql).all<T>()).results;
}

const wheres = (requests: string[]) =>
  requests.filter((url) => url.includes('/query?')).map((url) => new URL(url).searchParams.get('where'));

describe('minneapolis-food-inspections', () => {
  it('checks daily for the weekly republish', () => {
    expect(minneapolisFoodInspections).toMatchObject({ id: 'minneapolis-food-inspections', intervalHours: 24 });
  });

  it('maps an inspection and its violations from the header and violation rows', () => {
    expect(toInspection([row(0), row(1)] as Rows)).toEqual({
      id: 1000001,
      row: {
        facility_name: 'EXAMPLE GRILL LLC',
        facility_name_norm: 'EXAMPLE GRILL',
        facility_license_ref: 'LIC000001',
        address: '100 EXAMPLE AVE S',
        address_norm: '100 EXAMPLE AVE S|MINNEAPOLIS',
        county_pin: '0000000000001',
        state_pin: '27053-0000000000001',
        inspection_type: 'Routine',
        inspected_on: '2026-11-30',
        result: 'Complete',
        score: 94,
        violation_count: 1,
      },
      violations: [
        {
          code_item: 'MN Rule 0000.0001',
          code_text: 'Keep example food at the right temperature.',
          priority: 'Priority1',
          points: 4,
          status: 'Observed',
          comments: 'Example cooler read too warm. Repair and recheck.',
        },
      ],
    });
    expect(toInspection([row(2)] as Rows)).toMatchObject({
      id: 1000002,
      row: { inspection_type: 'Follow-Up', inspected_on: '2026-10-26', score: 100, violation_count: 0 },
      violations: [],
    });
  });

  it('reads an inspection without a header row, odd addresses and parcels, and refuses bad numbers', () => {
    expect(toInspection([row(1)] as Rows)).toMatchObject({ row: { score: 94, violation_count: 1 } });
    const map = (overrides: Attributes) => toInspection([row(0, overrides)] as Rows).row;
    expect(map({ FullAddress: 'NICOLLET MALL', APN: '12345' })).toMatchObject({ address_norm: null, county_pin: '12345', state_pin: null });
    expect(map({ FullAddress: ' ', APN: null, BusinessName: null, DateOfInspection: null, InspectionScore: null })).toMatchObject({
      address: null,
      address_norm: null,
      state_pin: null,
      facility_name: null,
      facility_name_norm: null,
      inspected_on: null,
      score: null,
    });
    expect(() => map({ InspectionIDNumber: null })).toThrow('minneapolis-food-inspections: a row has no whole InspectionIDNumber "null"');
    expect(() => map({ InspectionIDNumber: 1.5 })).toThrow('no whole InspectionIDNumber "1.5"');
    expect(() => map({ InspectionScore: 'high' })).toThrow(
      'minneapolis-food-inspections: inspection 1000001 has a non-numeric InspectionScore "high"',
    );
    expect(() => toInspection([row(1, { ViolationPoints: 'four' })] as Rows)).toThrow('non-numeric ViolationPoints "four"');
  });

  it('groups a page into inspections and leaves the last one for the next page when more rows follow', () => {
    const page = [...inspection(1, 1), ...inspection(2, 2)] as Rows;
    expect(pageInspections(page, false).map((item) => [item.id, item.violations.length])).toEqual([
      [1, 1],
      [2, 2],
    ]);
    expect(pageInspections(page, true).map((item) => item.id)).toEqual([1]);
    expect(pageInspections([], false)).toEqual([]);
    expect(() => pageInspections(inspection(3, 2) as Rows, true)).toThrow('inspection 3 has more rows than a page');
  });

  it('loads every inspection first, with its violations and a people_index row', async () => {
    const db = createTestDb();
    const layer = fakeLayer(FIXTURE.features.map((feature) => feature.attributes));
    const result = await ingestMinneapolisFoodInspections(context(db, layer.fetch, NOW, null));
    expect(result).toMatchObject({ done: true, rowsChanged: 2 });
    expect(JSON.parse(result.cursor as string)).toEqual({ editDate: EDIT_DATE, lastFullAt: NOW });
    expect(wheres(layer.requests)).toEqual(['InspectionIDNumber > 0']);
    expect(Object.fromEntries(new URL(layer.requests[1]).searchParams)).toMatchObject({
      orderByFields: 'InspectionIDNumber,ViolationIDNumber',
      returnGeometry: 'false',
      resultRecordCount: '2000',
    });

    expect(await rows(db, "SELECT * FROM inspections WHERE source_record_id = '1000001'")).toEqual([
      expect.objectContaining({
        source_id: 'minneapolis-food-inspections',
        source_as_of: '2026-12-06T14:07:34Z',
        first_seen_at: NOW,
        changed_at: NOW,
        removed_at: null,
        facility_license_ref: 'LIC000001',
        state_pin: '27053-0000000000001',
        score: 94,
        violation_count: 1,
      }),
    ]);
    expect(
      await rows(db, 'SELECT inspection_id, code_item, code_text, priority, points, status, comments FROM inspection_violations'),
    ).toEqual([
      {
        inspection_id: 1,
        code_item: 'MN Rule 0000.0001',
        code_text: 'Keep example food at the right temperature.',
        priority: 'Priority1',
        points: 4,
        status: 'Observed',
        comments: 'Example cooler read too warm. Repair and recheck.',
      },
    ]);
    expect(
      await rows(
        db,
        "SELECT name, name_norm, entity_kind, role, record_id, shared_key FROM people_index WHERE record_table = 'inspections' ORDER BY record_id",
      ),
    ).toEqual([
      {
        name: 'EXAMPLE GRILL LLC',
        name_norm: 'EXAMPLE GRILL',
        entity_kind: 'business',
        role: 'facility',
        record_id: 1,
        shared_key: 'LIC000001',
      },
      { name: 'SAMPLE TACOS', name_norm: 'SAMPLE TACOS', entity_kind: 'unknown', role: 'facility', record_id: 2, shared_key: 'LIC000002' },
    ]);
  });

  it('pages without splitting an inspection', async () => {
    const db = createTestDb();
    const layer = fakeLayer([...inspection(1, 2), ...inspection(2, 1), ...inspection(3, 0)]);
    layer.pageRows = 4;
    const result = await ingestMinneapolisFoodInspections(context(db, layer.fetch, NOW, null));
    expect(result).toMatchObject({ done: true, rowsChanged: 3 });
    expect(wheres(layer.requests)).toEqual(['InspectionIDNumber > 0', 'InspectionIDNumber > 1']);
    expect(await rows(db, 'SELECT source_record_id, violation_count FROM inspections ORDER BY id')).toEqual([
      { source_record_id: '1', violation_count: 2 },
      { source_record_id: '2', violation_count: 1 },
      { source_record_id: '3', violation_count: 0 },
    ]);
    expect(await rows(db, 'SELECT inspection_id, code_item FROM inspection_violations ORDER BY id')).toEqual([
      { inspection_id: 1, code_item: 'Rule 0' },
      { inspection_id: 1, code_item: 'Rule 1' },
      { inspection_id: 2, code_item: 'Rule 0' },
    ]);
  });

  it('reads one more page after a full page that lacks the more-rows flag', async () => {
    const db = createTestDb();
    const layer = fakeLayer(Array.from({ length: 1001 }, (_, index) => inspection(index + 1, 1)).flat());
    layer.flag = false;
    const result = await ingestMinneapolisFoodInspections(context(db, layer.fetch, NOW, null));
    expect(result).toMatchObject({ done: true, rowsChanged: 1001 });
    expect(wheres(layer.requests)).toEqual(['InspectionIDNumber > 0', 'InspectionIDNumber > 999']);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM inspection_violations')).toEqual([{ n: 1001 }]);
  });

  it('skips a day when the layer was not republished, then rewrites only changed inspections from the last 60 days', async () => {
    const db = createTestDb();
    const layer = fakeLayer([...inspection(1, 2), ...inspection(2, 1)]);
    const loaded = await ingestMinneapolisFoodInspections(context(db, layer.fetch, NOW, null));

    layer.requests = [];
    const unchanged = await ingestMinneapolisFoodInspections(context(db, layer.fetch, NEXT_DAY, loaded.cursor));
    expect(unchanged).toEqual({ done: true, cursor: loaded.cursor, rowsChanged: 0 });
    expect(layer.requests).toEqual([`${LAYER_URL}?f=json`]);

    layer.requests = [];
    layer.editDate = EDIT_DATE + 86_400_000;
    const corrected = inspection(1, 2);
    corrected[2].ViolationStatus = 'Corrected';
    layer.features = [...corrected, ...inspection(2, 1)];
    const recent = await ingestMinneapolisFoodInspections(context(db, layer.fetch, NEXT_DAY, loaded.cursor));
    expect(recent).toMatchObject({ done: true, rowsChanged: 1 });
    expect(JSON.parse(recent.cursor as string)).toEqual({ editDate: EDIT_DATE + 86_400_000, lastFullAt: NOW });
    expect(wheres(layer.requests)).toEqual(["DateOfInspection >= TIMESTAMP '2026-10-08 00:00:00' AND InspectionIDNumber > 0"]);

    expect(await rows(db, 'SELECT source_record_id, first_seen_at, changed_at FROM inspections ORDER BY id')).toEqual([
      { source_record_id: '1', first_seen_at: NOW, changed_at: NEXT_DAY },
      { source_record_id: '2', first_seen_at: NOW, changed_at: NOW },
    ]);
    expect(await rows(db, 'SELECT inspection_id, status FROM inspection_violations ORDER BY inspection_id, id')).toEqual([
      { inspection_id: 1, status: 'Observed' },
      { inspection_id: 1, status: 'Corrected' },
      { inspection_id: 2, status: 'Observed' },
    ]);
    expect(await rows(db, 'SELECT record_id, first_seen_at FROM people_index ORDER BY record_id')).toEqual([
      { record_id: 1, first_seen_at: NEXT_DAY },
      { record_id: 2, first_seen_at: NOW },
    ]);
  });

  it('marks inspections gone from a monthly full pass removed, and restores one that returns', async () => {
    const db = createTestDb();
    const layer = fakeLayer([...inspection(1, 1), ...inspection(2, 0)]);
    const loaded = await ingestMinneapolisFoodInspections(context(db, layer.fetch, NOW, null));

    layer.features = inspection(2, 0);
    const full = await ingestMinneapolisFoodInspections(context(db, layer.fetch, NEXT_MONTH, loaded.cursor));
    expect(full).toMatchObject({ done: true, rowsChanged: 1 });
    expect(JSON.parse(full.cursor as string)).toMatchObject({ lastFullAt: NEXT_MONTH });
    expect(await rows(db, 'SELECT source_record_id, removed_at FROM inspections ORDER BY id')).toEqual([
      { source_record_id: '1', removed_at: NEXT_MONTH },
      { source_record_id: '2', removed_at: null },
    ]);
    expect(await rows(db, 'SELECT removed_at FROM people_index WHERE record_id = 1')).toEqual([{ removed_at: NEXT_MONTH }]);

    layer.features = [...inspection(1, 1), ...inspection(2, 0)];
    layer.editDate = EDIT_DATE + 2 * 86_400_000;
    await ingestMinneapolisFoodInspections(context(db, layer.fetch, '2027-01-07T15:00:00Z', full.cursor));
    expect(await rows(db, "SELECT removed_at FROM inspections WHERE source_record_id = '1'")).toEqual([{ removed_at: null }]);
    expect(await rows(db, 'SELECT removed_at FROM people_index WHERE record_id = 1')).toEqual([{ removed_at: null }]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM inspection_violations WHERE inspection_id = 1')).toEqual([{ n: 1 }]);
  });

  it('pauses when the budget runs out, between pages and between chunks, and resumes after the last inspection written', async () => {
    const db = createTestDb();
    const layer = fakeLayer(Array.from({ length: 150 }, (_, index) => inspection(index + 1, index % 2)).flat());
    const paused = await ingestMinneapolisFoodInspections(context(db, layer.fetch, NOW, null, 0));
    expect(paused).toMatchObject({ done: false, rowsChanged: 0 });
    expect(JSON.parse(paused.cursor as string).pass).toMatchObject({ full: true, startedAt: NOW, afterId: 0, seen: 0 });

    const chunk = await ingestMinneapolisFoodInspections(context(db, layer.fetch, NOW, paused.cursor, 1));
    expect(chunk).toMatchObject({ done: false, rowsChanged: 100 });
    expect(JSON.parse(chunk.cursor as string).pass).toMatchObject({ afterId: 100, seen: 100 });

    layer.requests = [];
    const rest = await ingestMinneapolisFoodInspections(context(db, layer.fetch, NOW, chunk.cursor, 1));
    expect(rest).toMatchObject({ done: false, rowsChanged: 50 });
    expect(wheres(layer.requests)).toEqual(['InspectionIDNumber > 100']);

    const finished = await ingestMinneapolisFoodInspections(context(db, layer.fetch, NOW, rest.cursor));
    expect(finished).toMatchObject({ done: true, rowsChanged: 0 });
    expect(JSON.parse(finished.cursor as string)).toEqual({ editDate: EDIT_DATE, lastFullAt: NOW });
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM inspections WHERE removed_at IS NULL')).toEqual([{ n: 150 }]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM inspection_violations')).toEqual([{ n: 75 }]);
  });

  it('indexes no facility name that is missing or normalizes to nothing', async () => {
    const db = createTestDb();
    const unnamed = (id: number, BusinessName: string | null) => inspection(id, 0).map((item) => ({ ...item, BusinessName }));
    const layer = fakeLayer([...unnamed(1, null), ...unnamed(2, '---'), ...inspection(3, 0)]);
    await ingestMinneapolisFoodInspections(context(db, layer.fetch, NOW, null));
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM inspections')).toEqual([{ n: 3 }]);
    expect(await rows(db, 'SELECT record_id FROM people_index')).toEqual([{ record_id: 3 }]);
  });

  it('starts a pass when the layer gives no edit date', async () => {
    const db = createTestDb();
    const layer = fakeLayer(inspection(1, 0));
    layer.editDate = null;
    const loaded = await ingestMinneapolisFoodInspections(context(db, layer.fetch, NOW, null));
    expect(JSON.parse(loaded.cursor as string)).toEqual({ editDate: null, lastFullAt: NOW });
    expect(await rows(db, 'SELECT source_as_of FROM inspections')).toEqual([{ source_as_of: null }]);
    layer.requests = [];
    await ingestMinneapolisFoodInspections(context(db, layer.fetch, NEXT_DAY, loaded.cursor));
    expect(wheres(layer.requests)).toHaveLength(1);
  });

  it('fails with a named error instead of guessing', async () => {
    const db = createTestDb();
    const answer =
      (body: unknown, status = 200): SourceFetch =>
      async (url) =>
        url.endsWith('?f=json') ? Response.json({ editingInfo: { dataLastEditDate: EDIT_DATE } }) : Response.json(body, { status });
    const run = (fetch: SourceFetch) => ingestMinneapolisFoodInspections(context(db, fetch, NOW, null));
    await expect(run(answer({}, 503))).rejects.toThrow('minneapolis-food-inspections: query answered HTTP 503');
    await expect(run(answer({ error: { message: 'Invalid query' } }))).rejects.toThrow(
      'minneapolis-food-inspections: query failed: Invalid query',
    );
    await expect(run(answer({ error: { code: 400 } }))).rejects.toThrow('minneapolis-food-inspections: query failed: {"code":400}');
    await expect(run(answer({}))).rejects.toThrow('minneapolis-food-inspections: query answer has no features');
    await expect(run(answer({ features: [] }))).rejects.toThrow('refusing to treat every inspection as removed');
    await expect(run(async () => new Response('', { status: 500 }))).rejects.toThrow(
      'minneapolis-food-inspections: layer info answered HTTP 500',
    );
  });
});
