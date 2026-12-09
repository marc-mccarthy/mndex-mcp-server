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

const LICENSES: Row[] = [
  {
    license_number: 'BC001',
    name: 'Acme Builders LLC',
    name_norm: 'ACME BUILDERS',
    dba_name: 'Acme Homes',
    dba_name_norm: 'ACME HOMES',
    license_type: 'Residential Building Contractor',
    city: 'Blaine',
    expires_on: '2028-03-31',
    enforcement_action: 1,
    source_as_of: '2026-12-05T06:00:00Z',
  },
  { license_number: 'BC009', name: 'Acme Builders', name_norm: 'ACME BUILDERS', status: 'expired' },
  { license_number: 'EL002', name: 'Bright Electric Inc', name_norm: 'BRIGHT ELECTRIC' },
  { license_number: 'NN005', holder_kind: 'person' },
];

const EVENTS: Row[] = [
  { license_number: 'BC001', event: 'added', new_value: 'issued', observed_at: '2026-11-02T08:00:00Z' },
  { license_number: 'BC001', event: 'enforcement_flagged', old_value: '0', new_value: '1', observed_at: '2026-12-03T08:00:00Z' },
  { license_number: 'EL002', event: 'added', new_value: 'issued', observed_at: '2026-11-02T08:00:00Z' },
];

const PERMITS: Row[] = [
  { permit_number: 'P1', contractor_name: 'ACME BUILDERS LLC', contractor_license_number: 'BC001', issued_on: '2026-10-01' },
  { permit_number: 'P2', contractor_name: 'Someone Else', issued_on: '2026-09-01', valuation_cents: 2_500_000 },
  { permit_number: 'P3', contractor_name: 'Acme Homes', contractor_name_norm: 'ACME HOMES', applied_on: '2026-11-15' },
  { permit_number: 'P4', contractor_name: 'Bright Electric', contractor_name_norm: 'BRIGHT ELECTRIC', issued_on: '2026-11-01' },
  { permit_number: 'P5', contractor_license_number: 'BC001', issued_on: '2026-11-20', removed_at: '2026-11-25T08:00:00Z' },
  { permit_number: 'P6', contractor_license_number: 'BC009', issued_on: '2025-05-01' },
];

const AWARDS: Row[] = [
  {
    source_id: 'connex',
    source_record_id: 'A1',
    title: 'Mill and overlay',
    awardee_name: 'Acme Builders, LLC',
    awardee_name_norm: 'ACME BUILDERS',
    award_cents: 123_456_78,
    awarded_on: '2026-08-01',
  },
  {
    source_id: 'connex',
    source_record_id: 'A2',
    title: 'Withdrawn',
    awardee_name_norm: 'ACME BUILDERS',
    awarded_on: '2026-09-01',
    removed_at: '2026-09-02T08:00:00Z',
  },
];

async function seed(): Promise<D1Database> {
  const db = createTestDb();
  for (const row of LICENSES) {
    await insert(db, 'licenses', {
      ...PROVENANCE,
      source_id: 'dli-licenses',
      source_record_id: row.license_number,
      holder_kind: 'business',
      status: 'issued',
      ...row,
    });
  }
  for (const row of EVENTS) await insert(db, 'license_events', row);
  for (const [index, row] of PERMITS.entries()) {
    await insert(db, 'permits', {
      ...PROVENANCE,
      id: index + 1,
      source_id: 'minneapolis-permits',
      source_record_id: row.permit_number,
      status: 'issued',
      ...row,
    });
  }
  await insert(db, 'permit_contacts', {
    source_id: 'minneapolis-permits',
    permit_id: 2,
    role: 'contractor',
    name: 'Acme',
    license_number: 'BC001',
  });
  for (const [index, row] of AWARDS.entries()) await insert(db, 'contract_awards', { ...PROVENANCE, id: index + 1, ...row });
  await insert(db, 'opportunities', {
    ...PROVENANCE,
    id: 1,
    source_id: 'mndot-lettings',
    source_record_id: 'L1',
    title: 'Bridge deck',
    status: 'closed',
    due_at: '2026-10-15T14:00:00Z',
    detail_url: 'https://example.test/letting/L1',
  });
  const bidders: Row[] = [
    {
      source_id: 'connex',
      award_id: 1,
      rank: 1,
      bidder_name: 'Acme Builders LLC',
      bidder_name_norm: 'ACME BUILDERS',
      bid_cents: 123_456_78,
    },
    { source_id: 'connex', award_id: 2, rank: 1, bidder_name: 'Acme Builders LLC', bidder_name_norm: 'ACME BUILDERS' },
    {
      source_id: 'mndot-lettings',
      opportunity_id: 1,
      rank: 2,
      bidder_name: 'ACME BUILDERS',
      bidder_name_norm: 'ACME BUILDERS',
      bid_cents: 99_00,
    },
    { source_id: 'mndot-lettings', opportunity_id: 1, rank: 1, bidder_name: 'Other Co', bidder_name_norm: 'OTHER' },
  ];
  for (const row of bidders) await insert(db, 'award_bidders', row);
  return db;
}

const call = (db: D1Database, args: Record<string, unknown>) => callTool(db, 'mndex_contractor_profile', args);

interface Section {
  items: Row[];
  more: boolean;
}

function body(result: ToolResult) {
  const [content] = result.content as { type: string; text: string }[];
  return JSON.parse(content.text) as { notice: string; licenses: Section; permits: Section; awards_won: Section; bids_placed: Section };
}

const pick = (section: Section, key: string) => section.items.map((item) => [item[key], item.matched_by]);

describe('mndex_contractor_profile', () => {
  it('profiles a license number: its license and history, permits by number or name, awards and bids by name', async () => {
    const result = await call(await seed(), { license_number: 'BC001' });
    expect(result.isError).toBeFalsy();
    const profile = body(result);
    expect(profile.notice).toContain('possible matches');
    expect(profile.licenses.items).toHaveLength(1);
    expect(profile.licenses.items[0]).toMatchObject({
      matched_by: 'license_number',
      license_number: 'BC001',
      name: 'Acme Builders LLC',
      dba_name: 'Acme Homes',
      status: 'issued',
      expires_on: '2028-03-31',
      enforcement_action: true,
      renewal_in_progress: false,
      history: [
        { event: 'enforcement_flagged', old_value: '0', new_value: '1', observed_at: '2026-12-03T08:00:00Z' },
        { event: 'added', old_value: null, new_value: 'issued', observed_at: '2026-11-02T08:00:00Z' },
      ],
      source: { id: 'dli-licenses', link: SOURCE_INFO['dli-licenses'].url, as_of: '2026-12-05T06:00:00Z' },
    });
    expect(pick(profile.permits, 'permit_number')).toEqual([
      ['P3', 'name'],
      ['P1', 'license_number'],
      ['P2', 'license_number'],
    ]);
    expect(profile.permits.items[2]).toMatchObject({ valuation_dollars: 25_000, source: { id: 'minneapolis-permits' } });
    expect(profile.permits.items[1]).toMatchObject({ valuation_dollars: null });
    expect(profile.awards_won.items).toEqual([
      {
        matched_by: 'name',
        agency_id: null,
        title: 'Mill and overlay',
        contract_number: null,
        state_project_number: null,
        awardee_name: 'Acme Builders, LLC',
        award_dollars: 123_456.78,
        awarded_on: '2026-08-01',
        bid_opened_on: null,
        source: { id: 'connex', name: SOURCE_INFO.connex.name, link: SOURCE_INFO.connex.url, as_of: '2026-12-06T08:00:00Z' },
      },
    ]);
    expect(profile.bids_placed.items).toEqual([
      {
        matched_by: 'name',
        bidder_name: 'ACME BUILDERS',
        rank: 2,
        bid_dollars: 99,
        agency_id: null,
        title: 'Bridge deck',
        bid_on: '2026-10-15T14:00:00Z',
        source: {
          id: 'mndot-lettings',
          name: SOURCE_INFO['mndot-lettings'].name,
          link: 'https://example.test/letting/L1',
          as_of: '2026-12-06T08:00:00Z',
        },
      },
      expect.objectContaining({
        title: 'Mill and overlay',
        rank: 1,
        bid_on: '2026-08-01',
        source: expect.objectContaining({ id: 'connex' }),
      }),
    ]);
    expect(profile.bids_placed.items[1]).toMatchObject({ bid_dollars: 123_456.78 });
  });

  it('profiles a name: every license with that name as a possible match, current ones first', async () => {
    const profile = body(await call(await seed(), { name: 'acme builders, llc.' }));
    expect(pick(profile.licenses, 'license_number')).toEqual([
      ['BC001', 'name'],
      ['BC009', 'name'],
    ]);
    expect(profile.licenses.items[1]).toMatchObject({ history: [], enforcement_action: false });
    expect(pick(profile.permits, 'permit_number')).toEqual([
      ['P1', 'license_number_of_possible_match'],
      ['P2', 'license_number_of_possible_match'],
      ['P6', 'license_number_of_possible_match'],
    ]);
    expect(profile.awards_won.items).toHaveLength(1);
    expect(profile.bids_placed.items).toHaveLength(2);
  });

  it('matches a name given by its first words, like the other name tools', async () => {
    const db = createTestDb();
    const row = { ...PROVENANCE, source_id: 'dli-licenses', holder_kind: 'business', status: 'issued' };
    await insert(db, 'licenses', { ...row, source_record_id: 'K1', license_number: 'K1', name_norm: 'KUEPERS CONSTRUCTION' });
    await insert(db, 'licenses', { ...row, source_record_id: 'K2', license_number: 'K2', name_norm: 'KUEPERSON' });
    const permit = { ...PROVENANCE, source_id: 'minneapolis-permits', status: 'issued' };
    await insert(db, 'permits', { ...permit, source_record_id: 'P1', permit_number: 'P1', contractor_name_norm: 'KUEPERS INC OF MN' });
    await insert(db, 'contract_awards', {
      ...PROVENANCE,
      id: 1,
      source_id: 'connex',
      source_record_id: 'A1',
      awardee_name_norm: 'KUEPERS',
    });
    await insert(db, 'award_bidders', { source_id: 'connex', award_id: 1, bidder_name: 'Kuepers Inc', bidder_name_norm: 'KUEPERS' });
    const profile = body(await call(db, { name: 'Kuepers' }));
    expect(pick(profile.licenses, 'license_number')).toEqual([['K1', 'name']]);
    expect(pick(profile.permits, 'permit_number')).toEqual([['P1', 'name']]);
    expect(profile.awards_won.items).toHaveLength(1);
    expect(profile.bids_placed.items).toHaveLength(1);
  });

  it('finds a license number in any case, with spaces around it', async () => {
    const profile = body(await call(await seed(), { license_number: ' bc001 ' }));
    expect(pick(profile.licenses, 'license_number')).toEqual([['BC001', 'license_number']]);
    expect(pick(profile.permits, 'permit_number')).toContainEqual(['P1', 'license_number']);
  });

  it('marks more rows when a section passes the limit', async () => {
    const profile = body(await call(await seed(), { license_number: 'BC001', limit: 2 }));
    expect(pick(profile.permits, 'permit_number')).toEqual([
      ['P3', 'name'],
      ['P1', 'license_number'],
    ]);
    expect(profile.permits.more).toBe(true);
    expect(profile.bids_placed.more).toBe(false);
    expect(profile.licenses.more).toBe(false);
  });

  it('matches by name only the names a license has', async () => {
    const db = await seed();
    const electric = body(await call(db, { license_number: 'EL002' }));
    expect(pick(electric.permits, 'permit_number')).toEqual([['P4', 'name']]);
    const nameless = body(await call(db, { license_number: 'NN005' }));
    expect(pick(nameless.licenses, 'license_number')).toEqual([['NN005', 'license_number']]);
    expect(nameless.permits.items).toEqual([]);
    expect(nameless.awards_won.items).toEqual([]);
    expect(nameless.bids_placed.items).toEqual([]);
  });

  it('still lists permits naming a license number MNdex has no license for', async () => {
    const db = await seed();
    await insert(db, 'permits', {
      ...PROVENANCE,
      source_id: 'minneapolis-permits',
      source_record_id: 'P9',
      permit_number: 'P9',
      status: 'issued',
      contractor_license_number: 'ZZ404',
    });
    const profile = body(await call(db, { license_number: 'ZZ404' }));
    expect(profile.licenses.items).toEqual([]);
    expect(pick(profile.permits, 'permit_number')).toEqual([['P9', 'license_number']]);
    expect(profile.awards_won.items).toEqual([]);
    expect(profile.bids_placed.items).toEqual([]);
  });

  it('needs exactly one of license number and name, and a name with letters or digits', async () => {
    const db = createTestDb();
    const both = await call(db, { license_number: 'BC001', name: 'Acme' });
    expect(both.isError).toBe(true);
    expect(both.content).toEqual([{ type: 'text', text: 'give either license_number or name, not both' }]);
    expect((await call(db, {})).isError).toBe(true);
    const blank = await call(db, { name: '.,' });
    expect(blank.content).toEqual([{ type: 'text', text: 'name has no letters or digits' }]);
    expect((await call(db, { name: 'Acme', limit: 26 })).isError).toBe(true);
  });

  it('asks for one of license number and name when neither is given', async () => {
    expect((await call(createTestDb(), {})).content).toEqual([{ type: 'text', text: 'give license_number or name' }]);
  });

  it('reports a database error as a tool error', async () => {
    const result = await call(failingDb(new Error('D1 unavailable')), { license_number: 'BC001' });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: 'The database could not answer; try again shortly.' }]);
  });
});
