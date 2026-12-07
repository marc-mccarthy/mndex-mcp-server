import { describe, expect, it } from 'vitest';
import { SOURCE_INFO } from '../src/tools/sources.js';
import { callTool, failingDb, type ToolResult } from './bid-rows.js';
import { createTestDb } from './d1.js';

interface License {
  license_number: string;
  name: string;
  name_norm: string;
  dba_name?: string;
  dba_name_norm?: string;
  license_type?: string;
  city?: string;
  status?: string;
  source_as_of?: string;
  removed_at?: string;
}

const LICENSES: License[] = [
  {
    license_number: 'BC000001',
    name: 'Acme Builders LLC',
    name_norm: 'ACME BUILDERS',
    dba_name: 'Acme Homes',
    dba_name_norm: 'ACME HOMES',
    license_type: 'Residential Contractors',
    city: 'Blaine',
    source_as_of: '2026-12-05T06:00:00Z',
  },
  {
    license_number: 'BC000002',
    name: 'Acme Builders of MN Inc',
    name_norm: 'ACME BUILDERS OF MN',
    license_type: 'Residential Contractors',
    city: 'Duluth',
    status: 'revoked',
  },
  { license_number: 'EL000003', name: 'Acme Buildersmith', name_norm: 'ACME BUILDERSMITH', license_type: 'Electrical' },
  {
    license_number: 'PL000004',
    name: 'Zed Plumbing',
    name_norm: 'ZED PLUMBING',
    dba_name: 'Acme Builders',
    dba_name_norm: 'ACME BUILDERS',
    license_type: 'Plumbing',
    city: 'Blaine',
    status: 'expired',
  },
  {
    license_number: 'BC000005',
    name: 'Acme Builders Co',
    name_norm: 'ACME BUILDERS',
    license_type: 'Residential Contractors',
    removed_at: '2026-12-04T08:00:00Z',
  },
];

async function dbWith(licenses: License[]): Promise<D1Database> {
  const db = createTestDb();
  for (const license of licenses) {
    await db
      .prepare(
        `INSERT INTO licenses (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at,
          removed_at, license_number, holder_kind, license_type, name, name_norm, dba_name, dba_name_norm, city, status,
          enforcement_action)
        VALUES ('dli-licenses', ?1, '2026-12-06T08:00:00Z', ?2, 'hash', '2026-11-01T08:00:00Z', '2026-11-01T08:00:00Z',
          ?3, ?1, 'business', ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0)`,
      )
      .bind(
        license.license_number,
        license.source_as_of ?? null,
        license.removed_at ?? null,
        license.license_type ?? null,
        license.name,
        license.name_norm,
        license.dba_name ?? null,
        license.dba_name_norm ?? null,
        license.city ?? null,
        license.status ?? 'issued',
      )
      .run();
  }
  return db;
}

const call = (db: D1Database, args: Record<string, unknown>) => callTool(db, 'mndex_lookup_license', args);

function body(result: ToolResult) {
  const [content] = result.content as { type: string; text: string }[];
  return JSON.parse(content.text) as { notice?: string; licenses: Record<string, unknown>[]; next_cursor: string | null };
}

const found = (result: ToolResult) => body(result).licenses.map((license) => `${license.license_number} ${license.matched_by}`);

const errorText = (result: ToolResult) => (result.content as { text: string }[])[0].text;

describe('mndex_lookup_license', () => {
  it('finds a license by number, with every field and its source', async () => {
    const result = await call(await dbWith(LICENSES), { license_number: ' bc000001 ' });
    expect(result.isError).toBeFalsy();
    expect(body(result)).toEqual({
      licenses: [
        {
          matched_by: 'license_number',
          license_number: 'BC000001',
          holder_kind: 'business',
          name: 'Acme Builders LLC',
          dba_name: 'Acme Homes',
          license_type: 'Residential Contractors',
          license_subtype: null,
          address: null,
          city: 'Blaine',
          state: null,
          zip: null,
          phone: null,
          email: null,
          status: 'issued',
          status_raw: null,
          original_date: null,
          expires_on: null,
          enforcement_action: false,
          renewal_in_progress: false,
          removed_at: null,
          source: {
            id: 'dli-licenses',
            name: SOURCE_INFO['dli-licenses'].name,
            link: SOURCE_INFO['dli-licenses'].url,
            as_of: '2026-12-05T06:00:00Z',
          },
        },
      ],
      next_cursor: null,
    });
  });

  it('finds a removed license by number', async () => {
    const result = await call(await dbWith(LICENSES), { license_number: 'BC000005' });
    expect(body(result).licenses).toMatchObject([
      { license_number: 'BC000005', removed_at: '2026-12-04T08:00:00Z', source: { as_of: '2026-12-06T08:00:00Z' } },
    ]);
  });

  it('finds holders by whole name or first words, on the name or DBA, with a notice', async () => {
    const result = await call(await dbWith(LICENSES), { name: 'Acme Builders, LLC' });
    expect(found(result)).toEqual(['BC000001 name', 'BC000002 name', 'PL000004 dba_name']);
    expect(body(result).notice).toMatch(/possible matches/);
    expect(found(await call(await dbWith(LICENSES), { name: 'acme homes' }))).toEqual(['BC000001 dba_name']);
  });

  it('lists removed licenses only when asked', async () => {
    const result = await call(await dbWith(LICENSES), { name: 'Acme Builders', include_removed: true });
    expect(found(result)).toEqual(['BC000001 name', 'BC000002 name', 'BC000005 name', 'PL000004 dba_name']);
  });

  it('filters by type, status and city, with or without a name', async () => {
    const db = await dbWith(LICENSES);
    expect(found(await call(db, { license_type: 'residential contractors' }))).toEqual(['BC000001 filters', 'BC000002 filters']);
    expect(found(await call(db, { status: 'expired' }))).toEqual(['PL000004 filters']);
    expect(found(await call(db, { city: 'BLAINE' }))).toEqual(['BC000001 filters', 'PL000004 filters']);
    expect(found(await call(db, { name: 'Acme Builders', status: 'revoked', city: 'duluth' }))).toEqual(['BC000002 name']);
    expect(found(await call(db, { license_number: 'BC000001', status: 'revoked' }))).toEqual([]);
    expect(body(await call(db, { status: 'issued' })).notice).toBeUndefined();
  });

  it('pages with next_cursor in license number order', async () => {
    const db = await dbWith(LICENSES);
    const first = await call(db, { name: 'Acme Builders', limit: 2 });
    expect(found(first)).toEqual(['BC000001 name', 'BC000002 name']);
    expect(body(first).next_cursor).toBe('BC000002');
    const second = await call(db, { name: 'Acme Builders', limit: 2, cursor: 'BC000002' });
    expect(found(second)).toEqual(['PL000004 dba_name']);
    expect(body(second).next_cursor).toBeNull();
  });

  it('refuses no search, both number and name, a name with no letters, or a bad limit or status', async () => {
    const db = await dbWith([]);
    expect(errorText(await call(db, {}))).toBe('give license_number, or at least one of name, license_type, status or city');
    expect(errorText(await call(db, { include_removed: true }))).toBe(
      'give license_number, or at least one of name, license_type, status or city',
    );
    expect(errorText(await call(db, { license_number: 'BC000001', name: 'Acme' }))).toBe('give license_number or name, not both');
    expect(errorText(await call(db, { name: '--' }))).toBe('name has no letters or digits');
    expect((await call(db, { status: 'lapsed' })).isError).toBe(true);
    expect((await call(db, { status: 'issued', limit: 101 })).isError).toBe(true);
  });

  it('reports a database error as a tool error', async () => {
    const result = await call(failingDb(new Error('D1 unavailable')), { license_number: 'BC000001' });
    expect(result.isError).toBe(true);
    expect(errorText(result)).toBe('The database could not answer; try again shortly.');
  });
});
