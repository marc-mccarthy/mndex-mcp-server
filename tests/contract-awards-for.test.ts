import { describe, expect, it } from 'vitest';
import { SOURCE_INFO } from '../src/tools/sources.js';
import { callTool, failingDb, type ToolResult } from './bid-rows.js';
import { createTestDb } from './d1.js';

interface Award {
  source_id: string;
  record: string;
  agency_id: string;
  title: string;
  awardee_name: string;
  awardee_name_norm: string;
  award_cents?: number;
  awarded_on?: string;
  bid_opened_on?: string;
  award_text?: string;
  opportunity?: string;
  removed_at?: string;
}

type Bidder = [award_record: string, rank: number | null, name: string, name_norm: string, bid_cents: number | null];

const AWARDS: Award[] = [
  {
    source_id: 'mndot-lettings',
    record: '1001',
    agency_id: 'mndot',
    title: 'Hwy 10 resurfacing',
    awardee_name: 'Knife River Corporation North Central',
    awardee_name_norm: 'KNIFE RIVER CORPORATION NORTH CENTRAL',
    award_cents: 123456700,
    awarded_on: '2026-11-20',
    bid_opened_on: '2026-11-01',
    opportunity: '1001',
  },
  {
    source_id: 'maple-grove-bids',
    record: 'mg-7',
    agency_id: 'city-maple-grove',
    title: 'Park shelter',
    awardee_name: 'Acme Builders LLC',
    awardee_name_norm: 'ACME BUILDERS',
    award_cents: 50000000,
    bid_opened_on: '2026-10-15',
    award_text: 'Awarded to Acme Builders for the shelter roof',
  },
  {
    source_id: 'mndot-lettings',
    record: '1002',
    agency_id: 'mndot',
    title: 'Bridge 27001 repair',
    awardee_name: 'Acme Builders of MN Inc',
    awardee_name_norm: 'ACME BUILDERS OF MN',
    awarded_on: '2026-10-15',
  },
  {
    source_id: 'mndot-lettings',
    record: '1003',
    agency_id: 'mndot',
    title: 'Culvert, no date',
    awardee_name: 'Acme Buildersmith',
    awardee_name_norm: 'ACME BUILDERSMITH',
  },
  {
    source_id: 'mndot-lettings',
    record: '1004',
    agency_id: 'mndot',
    title: 'Withdrawn award',
    awardee_name: 'Knife River Corporation North Central',
    awardee_name_norm: 'KNIFE RIVER CORPORATION NORTH CENTRAL',
    awarded_on: '2026-12-01',
    removed_at: '2026-12-02T08:00:00Z',
  },
];

const BIDDERS: Bidder[] = [
  ['1001', 2, 'Acme Builders LLC', 'ACME BUILDERS', 130000000],
  ['1001', 1, 'Knife River Corporation North Central', 'KNIFE RIVER CORPORATION NORTH CENTRAL', 123456700],
  ['1001', null, 'Late Paving', 'LATE PAVING', null],
  ['1002', 1, 'Acme Builders of MN Inc', 'ACME BUILDERS OF MN', 900000],
];

async function dbWith(awards: Award[], bidders: Bidder[]): Promise<D1Database> {
  const db = createTestDb();
  await db
    .prepare(
      `INSERT INTO opportunities (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at, title,
        status, due_at, detail_url)
      VALUES ('mndot-lettings', '1001', '2026-12-06T08:00:00Z', 'hash', '2026-10-01T08:00:00Z', '2026-10-01T08:00:00Z',
        'SP 0202-123 Hwy 10', 'awarded', '2026-11-01T14:00:00Z', 'https://example.test/letting/1001')`,
    )
    .run();
  for (const award of awards) {
    await db
      .prepare(
        `INSERT INTO contract_awards (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at,
          changed_at, removed_at, agency_id, title, opportunity_source_record_id, awardee_name, awardee_name_norm,
          award_cents, awarded_on, bid_opened_on, award_text)
        VALUES (?1, ?2, '2026-12-06T08:00:00Z', ?3, 'hash', '2026-11-01T08:00:00Z', '2026-11-01T08:00:00Z', ?4, ?5, ?6, ?7,
          ?8, ?9, ?10, ?11, ?12, ?13)`,
      )
      .bind(
        award.source_id,
        award.record,
        award.source_id === 'maple-grove-bids' ? '2026-12-05T06:00:00Z' : null,
        award.removed_at ?? null,
        award.agency_id,
        award.title,
        award.opportunity ?? null,
        award.awardee_name,
        award.awardee_name_norm,
        award.award_cents ?? null,
        award.awarded_on ?? null,
        award.bid_opened_on ?? null,
        award.award_text ?? null,
      )
      .run();
  }
  for (const [record, rank, name, norm, cents] of bidders) {
    await db
      .prepare(
        `INSERT INTO award_bidders (source_id, award_id, rank, bidder_name, bidder_name_norm, bid_cents)
        SELECT source_id, id, ?2, ?3, ?4, ?5 FROM contract_awards WHERE source_record_id = ?1`,
      )
      .bind(record, rank, name, norm, cents)
      .run();
  }
  return db;
}

const call = (db: D1Database, args: Record<string, unknown>) => callTool(db, 'mndex_contract_awards_for', args);

function body(result: ToolResult) {
  const [content] = result.content as { type: string; text: string }[];
  return JSON.parse(content.text) as { notice?: string; awards: Record<string, unknown>[]; next_cursor: string | null };
}

const titles = (result: ToolResult) => body(result).awards.map((award) => award.title);

const errorText = (result: ToolResult) => (result.content as { text: string }[])[0].text;

describe('mndex_contract_awards_for', () => {
  it('lists awards newest first by award date, else bid opening, undated last, withdrawn left out', async () => {
    const result = await call(await dbWith(AWARDS, BIDDERS), {});
    expect(result.isError).toBeFalsy();
    expect(titles(result)).toEqual(['Hwy 10 resurfacing', 'Bridge 27001 repair', 'Park shelter', 'Culvert, no date']);
    expect(body(result).notice).toBeUndefined();
    expect(body(result).next_cursor).toBeNull();
  });

  it('gives each award its bidders in rank order, its solicitation and its source', async () => {
    const [award] = body(await call(await dbWith(AWARDS, BIDDERS), { agency: 'MnDOT', since: '2026-11-01' })).awards;
    expect(award).toEqual({
      agency_id: 'mndot',
      title: 'Hwy 10 resurfacing',
      contract_number: null,
      state_project_number: null,
      awardee_name: 'Knife River Corporation North Central',
      awardee_ref: null,
      award_dollars: 1234567,
      awarded_on: '2026-11-20',
      bid_opened_on: '2026-11-01',
      award_text: null,
      bidders: [
        { rank: 1, bidder_name: 'Knife River Corporation North Central', bidder_ref: null, bid_dollars: 1234567 },
        { rank: 2, bidder_name: 'Acme Builders LLC', bidder_ref: null, bid_dollars: 1300000 },
        { rank: null, bidder_name: 'Late Paving', bidder_ref: null, bid_dollars: null },
      ],
      solicitation: { title: 'SP 0202-123 Hwy 10', status: 'awarded', due_at: '2026-11-01T14:00:00Z' },
      source: {
        id: 'mndot-lettings',
        name: SOURCE_INFO['mndot-lettings'].name,
        link: 'https://example.test/letting/1001',
        as_of: '2026-12-06T08:00:00Z',
      },
    });
  });

  it('gives an award with no listed solicitation the source link and as-of date', async () => {
    const [award] = body(await call(await dbWith(AWARDS, BIDDERS), { agency: 'City of Maple Grove' })).awards;
    expect(award).toMatchObject({
      title: 'Park shelter',
      bidders: [],
      solicitation: null,
      source: { link: SOURCE_INFO['maple-grove-bids'].url, as_of: '2026-12-05T06:00:00Z' },
    });
  });

  it('finds a city agency by its bare name', async () => {
    const titles = body(await call(await dbWith(AWARDS, BIDDERS), { agency: 'Maple Grove' })).awards.map((award) => award.title);
    expect(titles).toEqual(['Park shelter']);
  });

  it('finds awards by awardee or bidder name, whole or by first words, with a notice', async () => {
    const db = await dbWith(AWARDS, BIDDERS);
    const byAwardee = await call(db, { awardee: 'Acme Builders, LLC' });
    expect(titles(byAwardee)).toEqual(['Bridge 27001 repair', 'Park shelter']);
    expect(body(byAwardee).notice).toMatch(/possible matches/);
    expect(titles(await call(db, { awardee: 'knife river' }))).toEqual(['Hwy 10 resurfacing']);
    expect(titles(await call(db, { bidder: 'Acme Builders' }))).toEqual(['Hwy 10 resurfacing', 'Bridge 27001 repair']);
    expect(body(await call(db, { bidder: 'late paving' })).notice).toMatch(/possible matches/);
  });

  it('filters by keyword in the title or award text and by an award date window', async () => {
    const db = await dbWith(AWARDS, BIDDERS);
    expect(titles(await call(db, { keyword: 'bridge' }))).toEqual(['Bridge 27001 repair']);
    expect(titles(await call(db, { keyword: 'roof' }))).toEqual(['Park shelter']);
    expect(titles(await call(db, { keyword: '100%' }))).toEqual([]);
    expect(titles(await call(db, { since: '2026-10-15', until: '2026-10-15' }))).toEqual(['Bridge 27001 repair', 'Park shelter']);
    expect(titles(await call(db, { until: '2026-11-19' }))).toEqual(['Bridge 27001 repair', 'Park shelter']);
  });

  it('pages with next_cursor through same-day and undated awards', async () => {
    const db = await dbWith(AWARDS, BIDDERS);
    const first = await call(db, { limit: 2 });
    expect(titles(first)).toEqual(['Hwy 10 resurfacing', 'Bridge 27001 repair']);
    const cursor = body(first).next_cursor;
    expect(cursor).toBe('2026-10-15|3');
    const second = await call(db, { limit: 1, cursor });
    expect(titles(second)).toEqual(['Park shelter']);
    expect(body(second).next_cursor).toBe('2026-10-15|2');
    const third = await call(db, { limit: 1, cursor: body(second).next_cursor });
    expect(titles(third)).toEqual(['Culvert, no date']);
    expect(body(third).next_cursor).toBeNull();
    expect(titles(await call(db, { cursor: '|4' }))).toEqual([]);
  });

  it('refuses a bad cursor, name, date or limit', async () => {
    const db = await dbWith([], []);
    expect(errorText(await call(db, { cursor: 'page 2' }))).toBe('cursor is not a next_cursor from this tool');
    expect(errorText(await call(db, { awardee: '--' }))).toBe('awardee has no letters or digits');
    expect(errorText(await call(db, { bidder: '..' }))).toBe('bidder has no letters or digits');
    expect((await call(db, { since: '2026-11' })).isError).toBe(true);
    expect((await call(db, { limit: 101 })).isError).toBe(true);
  });

  it('reports a database error as a tool error', async () => {
    const result = await call(failingDb(new Error('D1 unavailable')), {});
    expect(result.isError).toBe(true);
    expect(errorText(result)).toBe('The database could not answer; try again shortly.');
  });
});
