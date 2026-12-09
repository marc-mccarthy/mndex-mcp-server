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

async function insert(db: D1Database, table: string, row: Row): Promise<void> {
  const columns = Object.keys(row);
  await db
    .prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .bind(...Object.values(row))
    .run();
}

const BUSINESS_LICENSES: Row[] = [
  {
    id: 1,
    source_id: 'saint-paul-licenses',
    license_number: 'LIQ-1',
    category: 'liquor',
    license_type: 'Liquor On Sale',
    name: 'Acme Holdings LLC',
    name_norm: 'ACME HOLDINGS',
    dba_name: 'Acme Tap',
    dba_name_norm: 'ACME TAP',
    entity_form: 'LLC',
    status: 'active',
    issued_on: '2026-01-01',
    business_ref: 'B77',
    detail_url: 'https://example.test/license/1',
    source_as_of: '2026-12-05T06:00:00Z',
  },
  {
    id: 2,
    source_id: 'minneapolis-licenses',
    category: 'liquor',
    name: 'Other Bar',
    name_norm: 'OTHER BAR',
    dba_name: 'Acme Tap',
    dba_name_norm: 'ACME TAP',
    status: 'active',
    issued_on: '2025-01-01',
  },
  {
    id: 3,
    source_id: 'minneapolis-licenses',
    category: 'rental',
    name: 'Jane Sample',
    name_norm: 'JANE SAMPLE',
    status: 'active',
    issued_on: '2024-01-01',
    units: 4,
  },
  {
    id: 4,
    source_id: 'minneapolis-licenses',
    category: 'food',
    name: 'Acme Cafe',
    name_norm: 'ACME CAFE',
    status: 'expired',
    issued_on: '2026-06-01',
  },
  {
    id: 5,
    source_id: 'minneapolis-licenses',
    category: 'food',
    name: 'Acme Gone',
    name_norm: 'ACME GONE',
    status: 'active',
    removed_at: '2026-11-02T08:00:00Z',
  },
  { id: 6, source_id: 'minneapolis-licenses', category: 'food', name: 'Acmeville Diner', name_norm: 'ACMEVILLE DINER', status: 'active' },
];

const CONTACTS: Row[] = [
  { business_license_id: 1, role: 'officer', name: 'Pat Doe', name_norm: 'PAT DOE' },
  { business_license_id: 3, role: 'owner', name: 'Acme Property Co', name_norm: 'ACME PROPERTY', address: '1 Main St, Minneapolis MN' },
  { business_license_id: 3, role: 'other', role_raw: 'Manager', name: 'Sam Manager', name_norm: 'SAM MANAGER' },
];

async function seed(): Promise<D1Database> {
  const db = createTestDb();
  for (const row of BUSINESS_LICENSES) {
    await insert(db, 'business_licenses', { ...PROVENANCE, source_record_id: String(row.id), ...row });
  }
  for (const row of CONTACTS) await insert(db, 'license_contacts', { source_id: 'minneapolis-licenses', ...row });
  const awards: Row[] = [
    {
      source_id: 'mmb-transparency',
      agency_id: 'state-transportation',
      title: 'Professional/Technical',
      contract_number: '123',
      contract_type: 'Professional/Technical',
      awardee_name: 'ACME HOLDINGS LLC',
      awardee_name_norm: 'ACME HOLDINGS',
      award_cents: 50_000_00,
      starts_on: '2026-07-01',
      ends_on: '2027-06-30',
    },
    {
      source_id: 'connex',
      title: 'Mill and overlay',
      awardee_name: 'Acme Paving',
      awardee_name_norm: 'ACME PAVING',
      award_cents: 10_00,
      awarded_on: '2026-08-01',
    },
    {
      source_id: 'connex',
      title: 'Withdrawn',
      awardee_name_norm: 'ACME PAVING',
      awarded_on: '2026-09-01',
      removed_at: '2026-09-02T08:00:00Z',
    },
  ];
  for (const [index, row] of awards.entries())
    await insert(db, 'contract_awards', { ...PROVENANCE, source_record_id: `A${index}`, ...row });
  const payments: Row[] = [
    { budget_year: 2025, payee_name: 'ACME HOLDINGS LLC', payee_name_norm: 'ACME HOLDINGS', amount_cents: 2_000_00 },
    { budget_year: 2026, payee_name: 'ACME HOLDINGS LLC', payee_name_norm: 'ACME HOLDINGS', amount_cents: 1_234_56 },
    { budget_year: 2026, payee_name: 'OTHER', payee_name_norm: 'OTHER', amount_cents: 5 },
  ];
  for (const [index, row] of payments.entries()) {
    await insert(db, 'payments', {
      ...PROVENANCE,
      source_id: 'mmb-transparency',
      source_record_id: `P${index}`,
      payer_agency_id: 'state-mn',
      ...row,
    });
  }
  await insert(db, 'licenses', {
    ...PROVENANCE,
    source_id: 'dli-licenses',
    source_record_id: 'BC001',
    license_number: 'BC001',
    holder_kind: 'business',
    name: 'Acme Holdings LLC',
    name_norm: 'ACME HOLDINGS',
    status: 'issued',
  });
  const sites: Row[] = [
    {
      site_id: '42',
      name: 'Acme Holdings',
      name_norm: 'ACME HOLDINGS',
      active: 1,
      programs: '["Air quality"]',
      detail_url: 'https://example.test/site/42',
    },
    { site_id: '43', name: 'Acme Old Tank', name_norm: 'ACME OLD TANK', active: 0, programs: null },
  ];
  for (const row of sites)
    await insert(db, 'environmental_sites', { ...PROVENANCE, source_id: 'mpca-wimn', source_record_id: row.site_id, ...row });
  await insert(db, 'permits', {
    ...PROVENANCE,
    source_id: 'minneapolis-permits',
    source_record_id: 'PR1',
    permit_number: 'PR1',
    status: 'issued',
    contractor_name: 'ACME HOLDINGS LLC',
    contractor_name_norm: 'ACME HOLDINGS',
    valuation_cents: 2_500_000,
    issued_on: '2026-10-01',
  });
  return db;
}

const call = (db: D1Database, args: Record<string, unknown>) => callTool(db, 'mndex_business_profile', args);

interface Section {
  items: Row[];
  more: boolean;
}

interface Profile {
  notice: string;
  source_status?: unknown;
  business_licenses: Section;
  contracts: Section;
  payments: Section;
  dli_licenses: Section;
  environmental_sites: Section;
  permits: Section;
}

function body(result: ToolResult): Profile {
  const [content] = result.content as { type: string; text: string }[];
  return JSON.parse(content.text) as Profile;
}

describe('mndex_business_profile', () => {
  it('profiles a full name across every Part 2 table, as possible matches', async () => {
    const result = await call(await seed(), { name: 'Acme Holdings, LLC' });
    expect(result.isError).toBeFalsy();
    const profile = body(result);
    expect(profile.notice).toContain('possible match');
    expect(profile.business_licenses.items).toEqual([
      {
        matched_by: 'name',
        license_number: 'LIQ-1',
        business_ref: 'B77',
        agency_id: null,
        city_name: null,
        category: 'liquor',
        license_type: 'Liquor On Sale',
        license_subtype: null,
        name: 'Acme Holdings LLC',
        dba_name: 'Acme Tap',
        entity_form: 'LLC',
        status: 'active',
        status_raw: null,
        applied_on: null,
        issued_on: '2026-01-01',
        expires_on: null,
        address: null,
        zip: null,
        state_pin: null,
        units: null,
        contacts: [{ role: 'officer', role_raw: null, name: 'Pat Doe', address: null }],
        source: {
          id: 'saint-paul-licenses',
          name: SOURCE_INFO['saint-paul-licenses'].name,
          link: 'https://example.test/license/1',
          as_of: '2026-12-05T06:00:00Z',
        },
      },
    ]);
    expect(profile.contracts.items).toEqual([
      {
        agency_id: 'state-transportation',
        title: 'Professional/Technical',
        contract_number: '123',
        contract_type: 'Professional/Technical',
        awardee_name: 'ACME HOLDINGS LLC',
        award_dollars: 50_000,
        awarded_on: null,
        bid_opened_on: null,
        starts_on: '2026-07-01',
        ends_on: '2027-06-30',
        source: {
          id: 'mmb-transparency',
          name: SOURCE_INFO['mmb-transparency'].name,
          link: SOURCE_INFO['mmb-transparency'].url,
          as_of: '2026-12-06T08:00:00Z',
        },
      },
    ]);
    expect(profile.payments.items.map((item) => [item.budget_year, item.amount_dollars])).toEqual([
      [2026, 1_234.56],
      [2025, 2_000],
    ]);
    expect(profile.payments.items[0]).toMatchObject({ payer_agency_id: 'state-mn', payee_name: 'ACME HOLDINGS LLC' });
    expect(profile.dli_licenses.items).toEqual([
      expect.objectContaining({ license_number: 'BC001', status: 'issued', source: expect.objectContaining({ id: 'dli-licenses' }) }),
    ]);
    expect(profile.environmental_sites.items).toEqual([
      {
        site_id: '42',
        name: 'Acme Holdings',
        active: true,
        address: null,
        city_name: null,
        county_name: null,
        zip: null,
        programs: ['Air quality'],
        industry: null,
        state_pin: null,
        source: {
          id: 'mpca-wimn',
          name: SOURCE_INFO['mpca-wimn'].name,
          link: 'https://example.test/site/42',
          as_of: '2026-12-06T08:00:00Z',
        },
      },
    ]);
    expect(profile.permits.items).toEqual([
      expect.objectContaining({ permit_number: 'PR1', valuation_dollars: 25_000, contractor_name: 'ACME HOLDINGS LLC' }),
    ]);
  });

  it('matches first words, DBAs and license contacts, active first, never a removed row or a longer word', async () => {
    const profile = body(await call(await seed(), { name: 'acme' }));
    expect(profile.business_licenses.items.map((item) => [item.name, item.matched_by])).toEqual([
      ['Acme Holdings LLC', 'name'],
      ['Other Bar', 'dba'],
      ['Jane Sample', 'contact'],
      ['Acme Cafe', 'name'],
    ]);
    expect(profile.business_licenses.items[2]).toMatchObject({
      units: 4,
      contacts: [
        { role: 'owner', role_raw: null, name: 'Acme Property Co', address: '1 Main St, Minneapolis MN' },
        { role: 'other', role_raw: 'Manager', name: 'Sam Manager', address: null },
      ],
    });
    expect(profile.contracts.items.map((item) => item.title)).toEqual(['Mill and overlay', 'Professional/Technical']);
    expect(profile.environmental_sites.items.map((item) => [item.site_id, item.active, item.programs])).toEqual([
      ['42', true, ['Air quality']],
      ['43', false, null],
    ]);
  });

  it('marks more rows when a section passes the limit', async () => {
    const profile = body(await call(await seed(), { name: 'Acme', limit: 2 }));
    expect(profile.business_licenses.items).toHaveLength(2);
    expect(profile.business_licenses.more).toBe(true);
    expect(profile.payments.more).toBe(false);
  });

  it('returns empty sections for a name nothing has', async () => {
    const profile = body(await call(await seed(), { name: 'Nobody Here' }));
    const { source_status: _, ...rest } = profile;
    for (const section of Object.values(rest).filter((value) => typeof value !== 'string') as Section[]) {
      expect(section).toEqual({ items: [], more: false });
    }
  });

  it('needs a name with letters or digits and a limit up to 25', async () => {
    const db = createTestDb();
    expect((await call(db, {})).isError).toBe(true);
    const blank = await call(db, { name: '.,' });
    expect(blank.content).toEqual([{ type: 'text', text: 'name has no letters or digits' }]);
    expect((await call(db, { name: 'Acme', limit: 26 })).isError).toBe(true);
  });

  it('reports a database error as a tool error', async () => {
    const result = await call(failingDb(new Error('D1 unavailable')), { name: 'Acme' });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: 'The database could not answer; try again shortly.' }]);
  });
});
