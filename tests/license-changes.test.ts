import { describe, expect, it } from 'vitest';
import { SOURCE_INFO } from '../src/tools/sources.js';
import { callTool, failingDb, type ToolResult } from './bid-rows.js';
import { createTestDb } from './d1.js';

interface License {
  license_number: string;
  name: string;
  license_type?: string;
  license_subtype?: string | null;
  city?: string | null;
  zip?: string | null;
  status?: string;
  enforcement_action?: number;
  source_as_of?: string | null;
  removed_at?: string | null;
}

type Event = [license_number: string, event: string, old_value: string | null, new_value: string | null, observed_at: string];

const LICENSES: License[] = [
  {
    license_number: 'BC001',
    name: 'Acme Builders LLC',
    license_type: 'Residential Building Contractor',
    city: 'Blaine',
    zip: '55434-1234',
  },
  {
    license_number: 'EL002',
    name: 'Bright Electric Inc',
    license_type: 'Electrical Contractor',
    license_subtype: 'Class A',
    city: 'Duluth',
    zip: '55802',
    status: 'revoked',
    enforcement_action: 1,
    source_as_of: '2026-12-05T06:00:00Z',
  },
  {
    license_number: 'PL003',
    name: 'Pipe Pros',
    license_type: 'Plumbing Contractor',
    city: 'Blaine',
    status: 'expired',
    removed_at: '2026-12-04T08:00:00Z',
  },
];

const EVENTS: Event[] = [
  ['BC001', 'added', null, 'issued', '2026-11-20T08:00:00Z'],
  ['BC001', 'expiry_changed', '2026-12-31', '2028-12-31', '2026-12-02T08:00:00Z'],
  ['EL002', 'status_changed', 'issued', 'revoked', '2026-12-03T08:00:00Z'],
  ['EL002', 'enforcement_flagged', '0', '1', '2026-12-03T08:00:00Z'],
  ['PL003', 'status_changed', 'issued', 'expired', '2026-12-01T08:00:00Z'],
  ['PL003', 'removed', 'expired', null, '2026-12-04T08:00:00Z'],
];

async function dbWith(licenses: License[], events: Event[]): Promise<D1Database> {
  const db = createTestDb();
  for (const license of licenses) {
    await db
      .prepare(
        `INSERT INTO licenses (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at,
          removed_at, license_number, holder_kind, license_type, license_subtype, name, city, zip, status, enforcement_action)
        VALUES ('dli-licenses', ?1, '2026-12-06T08:00:00Z', ?2, 'hash', '2026-11-01T08:00:00Z', '2026-11-01T08:00:00Z',
          ?3, ?1, 'business', ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
      )
      .bind(
        license.license_number,
        license.source_as_of ?? null,
        license.removed_at ?? null,
        license.license_type ?? null,
        license.license_subtype ?? null,
        license.name,
        license.city ?? null,
        license.zip ?? null,
        license.status ?? 'issued',
        license.enforcement_action ?? 0,
      )
      .run();
  }
  for (const event of events) {
    await db
      .prepare('INSERT INTO license_events (license_number, event, old_value, new_value, observed_at) VALUES (?, ?, ?, ?, ?)')
      .bind(...event)
      .run();
  }
  return db;
}

const call = (db: D1Database, args: Record<string, unknown>) => callTool(db, 'mndex_license_changes', args);

function body(result: ToolResult) {
  const [content] = result.content as { type: string; text: string }[];
  return JSON.parse(content.text) as { changes: Record<string, unknown>[]; next_cursor: string | null };
}

const summary = (result: ToolResult) =>
  body(result).changes.map((change) => `${(change.license as { license_number: string }).license_number} ${change.event}`);

describe('mndex_license_changes', () => {
  it('lists changes seen since a date, newest first, including dropped licenses', async () => {
    const result = await call(await dbWith(LICENSES, EVENTS), { since: '2026-12-01' });
    expect(result.isError).toBeFalsy();
    expect(summary(result)).toEqual([
      'PL003 removed',
      'EL002 enforcement_flagged',
      'EL002 status_changed',
      'BC001 expiry_changed',
      'PL003 status_changed',
    ]);
    expect(body(result).next_cursor).toBeNull();
  });

  it('takes a UTC time as the start', async () => {
    const result = await call(await dbWith(LICENSES, EVENTS), { since: '2026-12-03T08:00:01Z' });
    expect(summary(result)).toEqual(['PL003 removed']);
  });

  it('gives each change its values, the license and its source', async () => {
    const db = await dbWith(LICENSES, EVENTS);
    const [revoked] = body(await call(db, { since: '2026-12-03', event: 'status_changed' })).changes;
    expect(revoked).toEqual({
      event: 'status_changed',
      old_value: 'issued',
      new_value: 'revoked',
      observed_at: '2026-12-03T08:00:00Z',
      license: {
        license_number: 'EL002',
        holder_kind: 'business',
        name: 'Bright Electric Inc',
        dba_name: null,
        license_type: 'Electrical Contractor',
        license_subtype: 'Class A',
        city: 'Duluth',
        zip: '55802',
        status: 'revoked',
        status_raw: null,
        expires_on: null,
        enforcement_action: true,
        removed_at: null,
      },
      source: {
        id: 'dli-licenses',
        name: SOURCE_INFO['dli-licenses'].name,
        link: SOURCE_INFO['dli-licenses'].url,
        as_of: '2026-12-05T06:00:00Z',
      },
    });
    const [added] = body(await call(db, { since: '2026-11-01', event: 'added' })).changes;
    expect(added).toMatchObject({
      license: { license_number: 'BC001', enforcement_action: false },
      source: { as_of: '2026-12-06T08:00:00Z' },
    });
  });

  it('filters by kind of change, new status, type, subtype, city and ZIP', async () => {
    const db = await dbWith(LICENSES, EVENTS);
    const since = '2026-11-01';
    expect(summary(await call(db, { since, event: 'enforcement_flagged' }))).toEqual(['EL002 enforcement_flagged']);
    expect(summary(await call(db, { since, new_status: 'expired' }))).toEqual(['PL003 status_changed']);
    expect(summary(await call(db, { since, event: 'removed', new_status: 'expired' }))).toEqual([]);
    expect(summary(await call(db, { since, license_type: 'electrical contractor' }))).toEqual([
      'EL002 enforcement_flagged',
      'EL002 status_changed',
    ]);
    expect(summary(await call(db, { since, license_subtype: 'class a', event: 'status_changed' }))).toEqual(['EL002 status_changed']);
    expect(summary(await call(db, { since, city: 'blaine', event: 'status_changed' }))).toEqual(['PL003 status_changed']);
    expect(summary(await call(db, { since, zip: '55434' }))).toEqual(['BC001 expiry_changed', 'BC001 added']);
  });

  it('pages with next_cursor, including changes seen at the same time', async () => {
    const db = await dbWith(LICENSES, EVENTS);
    const first = await call(db, { since: '2026-12-02', limit: 2 });
    expect(summary(first)).toEqual(['PL003 removed', 'EL002 enforcement_flagged']);
    const cursor = body(first).next_cursor;
    expect(cursor).toBe('2026-12-03T08:00:00Z|4');
    const second = await call(db, { since: '2026-12-02', limit: 2, cursor });
    expect(summary(second)).toEqual(['EL002 status_changed', 'BC001 expiry_changed']);
    expect(body(second).next_cursor).toBeNull();
  });

  it('refuses a cursor it did not give', async () => {
    const result = await call(await dbWith([], []), { since: '2026-12-01', cursor: 'page 2' });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: 'cursor is not a next_cursor from this tool' }]);
  });

  it('refuses a bad start, ZIP, kind of change or limit', async () => {
    const db = await dbWith([], []);
    expect((await call(db, { since: 'last week' })).isError).toBe(true);
    expect((await call(db, { since: '2026-12-01', zip: '5543' })).isError).toBe(true);
    expect((await call(db, { since: '2026-12-01', event: 'renewed' })).isError).toBe(true);
    expect((await call(db, { since: '2026-12-01', limit: 101 })).isError).toBe(true);
  });

  it('reports a database error as a tool error', async () => {
    const result = await call(failingDb(new Error('D1 unavailable')), { since: '2026-12-01' });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: 'The database could not answer; try again shortly.' }]);
  });
});
