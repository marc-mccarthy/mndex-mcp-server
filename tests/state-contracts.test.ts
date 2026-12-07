import { describe, expect, it } from 'vitest';
import { SOURCE_INFO } from '../src/tools/sources.js';
import { callTool, failingDb, type ToolResult } from './bid-rows.js';
import { createTestDb } from './d1.js';

interface Contract {
  number: string;
  source_id?: string;
  agency_id: string | null;
  contract_type: string;
  payee: string;
  payee_norm: string;
  cents: number | null;
  starts_on: string | null;
  ends_on: string | null;
  removed_at?: string;
}

const CONTRACTS: Contract[] = [
  {
    number: '0000900001',
    agency_id: 'state-example-board',
    contract_type: 'PT - Prof/Tech Services Contract',
    payee: 'EXAMPLE CONSULTING LLC',
    payee_norm: 'EXAMPLE CONSULTING',
    cents: 2500000,
    starts_on: '2026-07-01',
    ends_on: '2027-06-30',
  },
  {
    number: '0000900002',
    agency_id: 'state-admin-facilities-management',
    contract_type: 'ALP - Agency Service Contract',
    payee: 'SAMPLE BUILDERS, INC',
    payee_norm: 'SAMPLE BUILDERS',
    cents: 20703312,
    starts_on: '2025-05-26',
    ends_on: '2027-05-25',
  },
  {
    number: '0000900003',
    agency_id: 'state-natural-resources-department',
    contract_type: 'Master Prof/Tech Work Order',
    payee: 'SAMPLE BUILDERS OF MN',
    payee_norm: 'SAMPLE BUILDERS OF MN',
    cents: 0,
    starts_on: '2026-01-01',
    ends_on: '2026-12-31',
  },
  {
    number: '0000900004',
    agency_id: 'state-example-board',
    contract_type: 'RECS - Commerical Real Estate Lease',
    payee: 'SAMPLE BUILDERSMITH',
    payee_norm: 'SAMPLE BUILDERSMITH',
    cents: null,
    starts_on: null,
    ends_on: null,
  },
  {
    number: '0000900005',
    agency_id: 'state-example-board',
    contract_type: 'PT - Prof/Tech Services Contract',
    payee: 'GONE CONSULTING',
    payee_norm: 'GONE CONSULTING',
    cents: 100,
    starts_on: '2026-08-01',
    ends_on: '2026-12-15',
    removed_at: '2026-12-02T08:00:00Z',
  },
  {
    number: 'bid-1',
    source_id: 'mndot-lettings',
    agency_id: 'mndot',
    contract_type: 'PT - Prof/Tech Services Contract',
    payee: 'SAMPLE BUILDERS',
    payee_norm: 'SAMPLE BUILDERS',
    cents: 100,
    starts_on: '2026-09-01',
    ends_on: '2026-12-20',
  },
];

const AGENCIES = [
  ['state-example-board', 'Example Board'],
  ['state-admin-facilities-management', 'Admin - Facilities Management'],
  ['state-natural-resources-department', 'Natural Resources Department'],
];

async function dbWith(contracts: Contract[]): Promise<D1Database> {
  const db = createTestDb();
  for (const [id, name] of AGENCIES) {
    await db.prepare("INSERT INTO agencies (agency_id, name, level) VALUES (?, ?, 'state')").bind(id, name).run();
  }
  for (const contract of contracts) {
    await db
      .prepare(
        `INSERT INTO contract_awards (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at,
          removed_at, agency_id, title, contract_number, awardee_name, awardee_name_norm, award_cents, contract_type,
          starts_on, ends_on)
        VALUES (?1, ?2, '2026-12-06T08:00:00Z', 'hash', '2026-11-01T08:00:00Z', '2026-11-01T08:00:00Z', ?3, ?4, ?5, ?2, ?6,
          ?7, ?8, ?5, ?9, ?10)`,
      )
      .bind(
        contract.source_id ?? 'mmb-transparency',
        contract.number,
        contract.removed_at ?? null,
        contract.agency_id,
        contract.contract_type,
        contract.payee,
        contract.payee_norm,
        contract.cents,
        contract.starts_on,
        contract.ends_on,
      )
      .run();
  }
  return db;
}

const call = (db: D1Database, args: Record<string, unknown>) => callTool(db, 'mndex_state_contracts', args);

function body(result: ToolResult) {
  const [content] = result.content as { type: string; text: string }[];
  return JSON.parse(content.text) as { notice?: string; contracts: Record<string, unknown>[]; next_cursor: string | null };
}

const numbers = (result: ToolResult) => body(result).contracts.map((contract) => contract.contract_number);

const errorText = (result: ToolResult) => (result.content as { text: string }[])[0].text;

describe('mndex_state_contracts', () => {
  it('lists state contracts newest start first, undated last, leaving out removed and non-state awards', async () => {
    const result = await call(await dbWith(CONTRACTS), {});
    expect(result.isError).toBeFalsy();
    expect(numbers(result)).toEqual(['0000900001', '0000900003', '0000900002', '0000900004']);
    expect(body(result).notice).toBeUndefined();
    expect(body(result).next_cursor).toBeNull();
  });

  it('gives each contract its agency name, amount, dates and source', async () => {
    const [contract] = body(await call(await dbWith(CONTRACTS), { limit: 1 })).contracts;
    expect(contract).toEqual({
      contract_number: '0000900001',
      agency_id: 'state-example-board',
      agency_name: 'Example Board',
      contract_type: 'PT - Prof/Tech Services Contract',
      payee_name: 'EXAMPLE CONSULTING LLC',
      total_dollars: 25000,
      starts_on: '2026-07-01',
      ends_on: '2027-06-30',
      source: {
        id: 'mmb-transparency',
        name: SOURCE_INFO['mmb-transparency'].name,
        link: SOURCE_INFO['mmb-transparency'].url,
        as_of: '2026-12-06T08:00:00Z',
      },
    });
  });

  it('finds contracts by payee name, whole or by first words, with a notice', async () => {
    const db = await dbWith(CONTRACTS);
    const result = await call(db, { payee: 'Sample Builders, Inc.' });
    expect(numbers(result)).toEqual(['0000900003', '0000900002']);
    expect(body(result).notice).toMatch(/possible matches/);
    expect(numbers(await call(db, { payee: 'example consulting llc' }))).toEqual(['0000900001']);
  });

  it('filters by agency name words or exact name, contract type and amount', async () => {
    const db = await dbWith(CONTRACTS);
    expect(numbers(await call(db, { agency: 'natural resources' }))).toEqual(['0000900003']);
    expect(numbers(await call(db, { agency: 'Admin - Facilities Management' }))).toEqual(['0000900002']);
    expect(numbers(await call(db, { agency: '100%' }))).toEqual([]);
    expect(numbers(await call(db, { contract_type: 'prof/tech' }))).toEqual(['0000900001', '0000900003']);
    expect(numbers(await call(db, { min_dollars: 25000 }))).toEqual(['0000900001', '0000900002']);
    expect(numbers(await call(db, { max_dollars: 25000 }))).toEqual(['0000900001', '0000900003']);
    expect(numbers(await call(db, { min_dollars: 0.01, max_dollars: 24999.99 }))).toEqual([]);
  });

  it('filters by start and end windows and sorts ending soonest for re-bid leads', async () => {
    const db = await dbWith(CONTRACTS);
    expect(numbers(await call(db, { starts_since: '2026-01-01', starts_until: '2026-07-01' }))).toEqual(['0000900001', '0000900003']);
    const ending = await call(db, { ends_since: '2026-12-07', ends_until: '2027-06-01', sort: 'ending_soonest' });
    expect(numbers(ending)).toEqual(['0000900003', '0000900002']);
    expect(numbers(await call(db, { sort: 'ending_soonest' }))).toEqual(['0000900003', '0000900002', '0000900001', '0000900004']);
  });

  it('pages with next_cursor in either sort, through undated contracts', async () => {
    const db = await dbWith(CONTRACTS);
    const first = await call(db, { limit: 3 });
    expect(body(first).next_cursor).toBe('n|2025-05-26|2');
    const second = await call(db, { limit: 3, cursor: body(first).next_cursor });
    expect(numbers(second)).toEqual(['0000900004']);
    expect(body(second).next_cursor).toBeNull();

    const soonest = await call(db, { sort: 'ending_soonest', limit: 3 });
    expect(body(soonest).next_cursor).toBe('e|2027-06-30|1');
    const rest = await call(db, { sort: 'ending_soonest', limit: 1, cursor: body(soonest).next_cursor });
    expect(numbers(rest)).toEqual(['0000900004']);
    expect(body(rest).next_cursor).toBeNull();
  });

  it('pages between two undated contracts with an empty cursor date', async () => {
    const undated = CONTRACTS[3];
    const db = await dbWith([undated, { ...undated, number: '0000900006' }]);
    const first = await call(db, { limit: 1 });
    expect(numbers(first)).toEqual(['0000900006']);
    expect(body(first).next_cursor).toBe('n||2');
    const second = await call(db, { limit: 1, cursor: body(first).next_cursor });
    expect(numbers(second)).toEqual(['0000900004']);
    expect(body(second).next_cursor).toBeNull();
  });

  it('refuses a bad or other-sort cursor, an empty payee, a bad date, sort or limit', async () => {
    const db = await dbWith([]);
    const badCursor = 'cursor is not a next_cursor from this tool with this sort';
    expect(errorText(await call(db, { cursor: 'page 2' }))).toBe(badCursor);
    expect(errorText(await call(db, { cursor: 'n|2026-01-01|3', sort: 'ending_soonest' }))).toBe(badCursor);
    expect(errorText(await call(db, { payee: '--' }))).toBe('payee has no letters or digits');
    expect((await call(db, { ends_until: '2026-12' })).isError).toBe(true);
    expect((await call(db, { sort: 'oldest' })).isError).toBe(true);
    expect((await call(db, { limit: 101 })).isError).toBe(true);
  });

  it('reports a database error as a tool error', async () => {
    const result = await call(failingDb(new Error('D1 unavailable')), {});
    expect(result.isError).toBe(true);
    expect(errorText(result)).toBe('The database could not answer; try again shortly.');
  });
});
