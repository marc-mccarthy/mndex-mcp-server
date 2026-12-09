import { describe, expect, it } from 'vitest';
import { SOURCE_INFO } from '../src/tools/sources.js';
import { callTool, failingDb, type ToolResult } from './bid-rows.js';
import { createTestDb } from './d1.js';

type Row = Record<string, unknown>;

const PROVENANCE = {
  fetched_at: '2026-12-06T08:00:00Z',
  content_hash: 'hash',
  first_seen_at: '2026-11-01T08:00:00Z',
  changed_at: '2026-11-01T08:00:00Z',
};

const PERMITS: Row[] = [
  {
    permit_number: 'B1',
    city_name: 'Blaine',
    county_fips: '27003',
    permit_type: 'Building',
    sub_type: 'Re-Roof',
    description: 'Tear off and re-roof house',
    applied_on: '2026-10-20',
    issued_on: '2026-11-02',
    valuation_cents: 15_000_00,
    contractor_name: 'Acme Roofing LLC',
    contractor_name_norm: 'ACME ROOFING',
    contractor_license_number: 'BC001',
    detail_url: 'https://example.test/B1',
    source_as_of: '2026-11-03T00:00:00Z',
  },
  { permit_number: 'B2', city_name: 'Blaine', permit_type: 'Plumbing', applied_on: '2026-11-05', issued_on: '2026-11-10' },
  {
    permit_number: 'B3',
    city_name: 'Blaine',
    permit_type: 'Building',
    work_type: 'New 50%_off',
    issued_on: '2026-11-10',
    status: 'finaled',
  },
  { permit_number: 'B4', city_name: 'Anoka', permit_type: 'Building', issued_on: '2026-09-01', applied_on: '2026-08-01' },
  { permit_number: 'B5', city_name: 'Blaine', issued_on: '2026-11-20', removed_at: '2026-11-21T08:00:00Z' },
  { permit_number: 'B6', city_name: 'Blaine', applied_on: '2026-11-25', status: 'applied', valuation_cents: 900_000_00 },
];

async function seed(): Promise<D1Database> {
  const db = createTestDb();
  for (const [index, row] of PERMITS.entries()) {
    const permit: Row = {
      ...PROVENANCE,
      id: index + 1,
      source_id: 'blaine-permits',
      source_record_id: row.permit_number,
      status: 'issued',
      ...row,
    };
    const columns = Object.keys(permit);
    await db
      .prepare(`INSERT INTO permits (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
      .bind(...Object.values(permit))
      .run();
  }
  const contact = 'INSERT INTO permit_contacts (source_id, permit_id, role, name, license_number) VALUES (?, ?, ?, ?, ?)';
  await db.prepare(contact).bind('blaine-permits', 1, 'owner', 'Jordan Sample', null).run();
  await db.prepare(contact).bind('blaine-permits', 2, 'contractor', 'Best Plumbing', 'PC777').run();
  return db;
}

const call = (db: D1Database, args: Record<string, unknown>) => callTool(db, 'mndex_new_permits', args);

function body(result: ToolResult) {
  const [content] = result.content as { type: string; text: string }[];
  return JSON.parse(content.text) as { notice?: string; permits: Row[]; next_cursor: string | null };
}

const numbers = (result: ToolResult) => body(result).permits.map((permit) => permit.permit_number);

describe('mndex_new_permits', () => {
  it('lists permits issued since a date, newest first, with contacts and source', async () => {
    const result = await call(await seed(), { since: '2026-11-01' });
    expect(result.isError).toBeFalsy();
    const page = body(result);
    expect(page.notice).toBeUndefined();
    expect(page.permits.map((permit) => permit.permit_number)).toEqual(['B3', 'B2', 'B1']);
    expect(page.next_cursor).toBeNull();
    expect(page.permits[2]).toEqual({
      permit_number: 'B1',
      agency_id: null,
      city_name: 'Blaine',
      county_fips: '27003',
      permit_type: 'Building',
      sub_type: 'Re-Roof',
      work_type: null,
      description: 'Tear off and re-roof house',
      status: 'issued',
      status_raw: null,
      applied_on: '2026-10-20',
      issued_on: '2026-11-02',
      finaled_on: null,
      address: null,
      state_pin: null,
      valuation_dollars: 15_000,
      contractor_name: 'Acme Roofing LLC',
      contractor_license_number: 'BC001',
      contacts: [{ role: 'owner', name: 'Jordan Sample', license_number: null, address: null }],
      source: {
        id: 'blaine-permits',
        name: SOURCE_INFO['blaine-permits'].name,
        link: 'https://example.test/B1',
        as_of: '2026-11-03T00:00:00Z',
      },
    });
    expect(page.permits[1]).toMatchObject({ valuation_dollars: null, source: { link: SOURCE_INFO['blaine-permits'].url } });
  });

  it('lists permits applied for since a date', async () => {
    expect(numbers(await call(await seed(), { since: '2026-10-01', date: 'applied' }))).toEqual(['B6', 'B2', 'B1']);
  });

  it('filters by city, county, type, keyword, status and valuation', async () => {
    const db = await seed();
    expect(numbers(await call(db, { since: '2026-01-01', city: 'anoka' }))).toEqual(['B4']);
    expect(numbers(await call(db, { since: '2026-01-01', county_fips: '27003' }))).toEqual(['B1']);
    expect(numbers(await call(db, { since: '2026-01-01', type: 'roof' }))).toEqual(['B1']);
    expect(numbers(await call(db, { since: '2026-01-01', type: '50%_' }))).toEqual(['B3']);
    expect(numbers(await call(db, { since: '2026-01-01', type: 'plumb' }))).toEqual(['B2']);
    expect(numbers(await call(db, { since: '2026-01-01', keyword: 'tear off' }))).toEqual(['B1']);
    expect(numbers(await call(db, { since: '2026-01-01', status: 'finaled' }))).toEqual(['B3']);
    expect(numbers(await call(db, { since: '2026-01-01', date: 'applied', min_valuation_dollars: 15_000 }))).toEqual(['B6', 'B1']);
  });

  it('filters by contractor name as possible matches, or by license number on the permit or a contact', async () => {
    const db = await seed();
    const byName = body(await call(db, { since: '2026-01-01', contractor: 'ACME Roofing, L.L.C' }));
    expect(byName.notice).toContain('possible matches');
    expect(byName.permits.map((permit) => permit.permit_number)).toEqual(['B1']);
    expect(numbers(await call(db, { since: '2026-01-01', license_number: 'BC001' }))).toEqual(['B1']);
    expect(numbers(await call(db, { since: '2026-01-01', license_number: 'PC777' }))).toEqual(['B2']);
  });

  it('matches a contractor by the first words of its name, like the other name tools', async () => {
    const db = await seed();
    expect(numbers(await call(db, { since: '2026-01-01', contractor: 'Acme' }))).toEqual(['B1']);
    expect(numbers(await call(db, { since: '2026-01-01', contractor: 'Acme Roof' }))).toEqual([]);
  });

  it('matches a license number in any case, with spaces around it', async () => {
    const db = await seed();
    expect(numbers(await call(db, { since: '2026-01-01', license_number: ' bc001 ' }))).toEqual(['B1']);
    expect(numbers(await call(db, { since: '2026-01-01', license_number: 'pc777' }))).toEqual(['B2']);
  });

  it('pages with next_cursor through permits sharing a date', async () => {
    const db = await seed();
    const first = body(await call(db, { since: '2026-09-01', limit: 2 }));
    expect(first.permits.map((permit) => permit.permit_number)).toEqual(['B3', 'B2']);
    expect(first.next_cursor).toBe('2026-11-10|2');
    const second = body(await call(db, { since: '2026-09-01', limit: 2, cursor: first.next_cursor }));
    expect(second.permits.map((permit) => permit.permit_number)).toEqual(['B1', 'B4']);
    expect(second.next_cursor).toBeNull();
    const applied = body(await call(db, { since: '2026-01-01', date: 'applied', limit: 1 }));
    expect(applied.next_cursor).toBe('2026-11-25|6');
  });

  it('rejects a bad cursor, a nameless contractor and out-of-range input', async () => {
    const db = createTestDb();
    expect((await call(db, { since: '2026-01-01', cursor: 'nope' })).content).toEqual([
      { type: 'text', text: 'cursor is not a next_cursor from this tool' },
    ]);
    expect((await call(db, { since: '2026-01-01', contractor: '.,' })).content).toEqual([
      { type: 'text', text: 'contractor has no letters or digits' },
    ]);
    expect((await call(db, { since: '2026-11-01T00:00:00Z' })).isError).toBe(true);
    expect((await call(db, {})).isError).toBe(true);
    expect((await call(db, { since: '2026-01-01', limit: 101 })).isError).toBe(true);
    expect((await call(db, { since: '2026-01-01', min_valuation_dollars: -1 })).isError).toBe(true);
  });

  it('reports a database error as a tool error', async () => {
    const result = await call(failingDb(new Error('D1 unavailable')), { since: '2026-01-01' });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: 'The database could not answer; try again shortly.' }]);
  });
});
