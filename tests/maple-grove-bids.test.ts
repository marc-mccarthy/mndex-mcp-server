import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { civicPlusBidsSource } from '../src/ingest/civicplus-bids.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { BASE_URL, mapleGroveBids, parseAward, SITE, SOURCE_ID } from '../src/ingest/maple-grove-bids.js';
import type { IngestContext } from '../src/ingest/source.js';
import { type Detail, detailHtml, type ListRow, listHtml } from './civicplus-html.js';
import { createTestDb } from './d1.js';

// The production source waits 10 seconds between requests; the tests read the same site with no wait.
const ingest = civicPlusBidsSource({ ...SITE, crawlDelayMs: 0 }, 24).run;

interface FixtureDetail {
  bid_id: number;
  bid_title: string;
  category: string;
  status: string;
  description_html: string | null;
  publication: string;
  closing: string;
  bid_opening: string;
  contact: string;
  plan_and_spec: string;
  plan_holders: string;
}
const FIXTURE: {
  list: { bid_id: number; title: string; summary: string; status: string; closes: string }[];
  details: FixtureDetail[];
} = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'maple-grove-bids.json'), 'utf8'));
const NOW = '2026-12-06T15:00:00Z';
const NEXT_DAY = '2026-12-07T15:00:00Z';
const DAY_3 = '2026-12-08T15:00:00Z';
const LIST_URL = `${BASE_URL}bids.aspx?CatID=showStatus&txtSort=Category&showAllBids=on`;
const DETAIL_URL = `${BASE_URL}bids.aspx?bidID=`;

function detailOf(fixture: FixtureDetail): Detail {
  return {
    'Bid Title': fixture.bid_title,
    Category: fixture.category,
    Status: fixture.status,
    ...(fixture.description_html === null ? {} : { Description: fixture.description_html }),
    'Publication Date/Time': fixture.publication,
    'Closing Date/Time': fixture.closing,
    'Bid Opening Information': fixture.bid_opening,
    'Contact Person': fixture.contact,
    'Plan & Spec Available': fixture.plan_and_spec,
    'Plan Holders List': fixture.plan_holders,
  };
}

function fakeSite() {
  const state = {
    list: FIXTURE.list.map((row): ListRow => ({ ...row, bidID: String(row.bid_id), category: 'General bid opportunities' })),
    details: new Map<string, Detail>(FIXTURE.details.map((detail) => [String(detail.bid_id), detailOf(detail)])),
    requests: [] as string[],
  };
  const fetch: SourceFetch = async (url) => {
    state.requests.push(url);
    if (url === LIST_URL) return new Response(listHtml(state.list));
    const detail = state.details.get(url.slice(DETAIL_URL.length));
    return detail === undefined ? new Response('not found', { status: 404 }) : new Response(detailHtml(detail));
  };
  return Object.assign(state, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, now: string): IngestContext {
  return { db, fetch, now, cursor: null, firstLoad: false, budget: { deadline: Date.now() + 60_000, queriesLeft: 900 } };
}

async function rows<T = Record<string, unknown>>(db: D1Database, sql: string): Promise<T[]> {
  return (await db.prepare(sql).all<T>()).results;
}

const AWARD_902 = '<p>At their March 2, 2099 meeting, council awarded a contract to Example Paving Company.</p>';
const people = (db: D1Database) =>
  rows(db, 'SELECT name, name_norm, entity_kind, role, record_table, source_id, first_seen_at, removed_at FROM people_index ORDER BY id');
const bidders = (db: D1Database) => rows(db, 'SELECT rank, bidder_name, bidder_name_norm, bid_cents FROM award_bidders ORDER BY rank');

async function firstLoad() {
  const db = createTestDb();
  const site = fakeSite();
  const result = await ingest(context(db, site.fetch, NOW));
  return { db, site, result };
}

describe('maple-grove-bids', () => {
  it('stores bids with their bid numbers, and the award with every bidder', async () => {
    const { db, site, result } = await firstLoad();
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 3 });
    expect(site.requests).toEqual([LIST_URL, `${DETAIL_URL}901`, `${DETAIL_URL}902`]);
    expect(
      await rows(
        db,
        'SELECT source_record_id, agency_id, city_name, county_fips, agency_number, status, due_at, due_text, contact FROM opportunities ORDER BY 1',
      ),
    ).toEqual([
      {
        source_record_id: '901',
        agency_id: 'city-maple-grove',
        city_name: 'Maple Grove',
        county_fips: '27053',
        agency_number: '99-17',
        status: 'open',
        due_at: null,
        due_text: 'Open Until Contracted',
        contact: 'Example Engineers, 555-555-0100',
      },
      {
        source_record_id: '902',
        agency_id: 'city-maple-grove',
        city_name: 'Maple Grove',
        county_fips: '27053',
        agency_number: '99-01',
        status: 'awarded',
        due_at: '2100-02-02T05:59:00Z',
        due_text: null,
        contact: 'Example Engineers, 555-555-0100',
      },
    ]);
    expect(await rows(db, 'SELECT * FROM contract_awards')).toEqual([
      expect.objectContaining({
        source_id: SOURCE_ID,
        source_record_id: '902',
        first_seen_at: NOW,
        changed_at: NOW,
        removed_at: null,
        agency_id: 'city-maple-grove',
        title: '99-01 - Example Lake Road Rehab',
        contract_number: '99-01',
        state_project_number: null,
        opportunity_source_record_id: '902',
        awardee_name: 'Example Paving Company',
        awardee_name_norm: 'EXAMPLE PAVING',
        awardee_ref: null,
        award_cents: null,
        awarded_on: '2099-03-02',
        bid_opened_on: '2099-01-22',
        award_text: 'At their March 2, 2099 meeting, council awarded a contract to Example Paving Company.',
      }),
    ]);
    expect(await bidders(db)).toEqual([
      { rank: 1, bidder_name: 'Example Paving Company', bidder_name_norm: 'EXAMPLE PAVING', bid_cents: 107548376 },
      { rank: 2, bidder_name: 'Sample Asphalt, Inc.', bidder_name_norm: 'SAMPLE ASPHALT', bid_cents: 118418400 },
    ]);
    const shared = { entity_kind: 'business', source_id: SOURCE_ID, first_seen_at: NOW, removed_at: null };
    expect(await people(db)).toEqual([
      { name: 'Example Paving Company', name_norm: 'EXAMPLE PAVING', role: 'awardee', record_table: 'contract_awards', ...shared },
      { name: 'Example Paving Company', name_norm: 'EXAMPLE PAVING', role: 'bidder', record_table: 'award_bidders', ...shared },
      { name: 'Sample Asphalt, Inc.', name_norm: 'SAMPLE ASPHALT', role: 'bidder', record_table: 'award_bidders', ...shared },
    ]);
  });

  it('registers a daily source that honors the 10-second crawl delay', () => {
    expect(mapleGroveBids).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
    expect(SITE.crawlDelayMs).toBe(10_000);
    expect(SITE.skip({ bidId: '901', category: 'Public Works', title: 'Example', summary: null, status: 'Open', closes: '' })).toBe(false);
    expect(SITE.bidNumber?.('Snow removal')).toBeNull();
  });

  it('rereads every bid daily and leaves an unchanged award alone', async () => {
    const { db, site } = await firstLoad();
    const before = await rows(db, 'SELECT id FROM award_bidders ORDER BY id');
    site.requests.length = 0;
    expect(await ingest(context(db, site.fetch, NEXT_DAY))).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(site.requests).toHaveLength(3);
    expect(await rows(db, 'SELECT id FROM award_bidders ORDER BY id')).toEqual(before);
    expect(await rows(db, 'SELECT fetched_at, changed_at FROM contract_awards')).toEqual([{ fetched_at: NEXT_DAY, changed_at: NOW }]);
    expect((await people(db)).map((row) => row.first_seen_at)).toEqual([NOW, NOW, NOW]);
  });

  it('replaces the bidders and their people_index rows when the award changes', async () => {
    const { db, site } = await firstLoad();
    const detail = site.details.get('902') as Detail;
    detail.Description = `${AWARD_902}<p>Bids were opened January 22, 2099. The apparent results were as follows:</p>
      <p>Example Paving Company &nbsp; $1,075,483.76</p><p>Engineer's Estimate $1,000,000.00</p><p>Bid tab summary (PDF)</p><p>Other Builders LLC $1,100,000</p>`;
    const result = await ingest(context(db, site.fetch, NEXT_DAY));
    expect(result.rowsChanged).toBe(2);
    expect(await rows(db, 'SELECT changed_at, bid_opened_on FROM contract_awards')).toEqual([
      { changed_at: NEXT_DAY, bid_opened_on: '2099-01-22' },
    ]);
    expect(await bidders(db)).toEqual([
      { rank: null, bidder_name: 'Example Paving Company', bidder_name_norm: 'EXAMPLE PAVING', bid_cents: 107548376 },
      { rank: null, bidder_name: 'Other Builders LLC', bidder_name_norm: 'OTHER BUILDERS', bid_cents: 110000000 },
    ]);
    expect((await people(db)).map((row) => [row.name, row.role, row.first_seen_at])).toEqual([
      ['Example Paving Company', 'awardee', NEXT_DAY],
      ['Example Paving Company', 'bidder', NEXT_DAY],
      ['Other Builders LLC', 'bidder', NEXT_DAY],
    ]);
  });

  it('removes an award its description no longer names and restores it when it returns', async () => {
    const { db, site } = await firstLoad();
    const detail = site.details.get('902') as Detail;
    const original = detail.Description;
    detail.Description = '<p>Award pending.</p>';
    await ingest(context(db, site.fetch, NEXT_DAY));
    expect(await rows(db, 'SELECT removed_at FROM contract_awards')).toEqual([{ removed_at: NEXT_DAY }]);
    expect((await people(db)).map((row) => row.removed_at)).toEqual([NEXT_DAY, NEXT_DAY, NEXT_DAY]);
    detail.Description = original;
    await ingest(context(db, site.fetch, DAY_3));
    expect(await rows(db, 'SELECT removed_at FROM contract_awards')).toEqual([{ removed_at: null }]);
    expect((await people(db)).map((row) => [row.removed_at, row.first_seen_at])).toEqual([
      [null, DAY_3],
      [null, DAY_3],
      [null, DAY_3],
    ]);
    expect(await bidders(db)).toHaveLength(2);
  });

  it('keeps the stored award when the detail page is gone or the bid leaves the list', async () => {
    const { db, site } = await firstLoad();
    site.details.delete('902');
    await ingest(context(db, site.fetch, NEXT_DAY));
    site.list = site.list.filter((row) => row.bidID !== '902');
    await ingest(context(db, site.fetch, DAY_3));
    expect(await rows(db, "SELECT removed_at FROM opportunities WHERE source_record_id = '902'")).toEqual([{ removed_at: DAY_3 }]);
    expect(await rows(db, 'SELECT removed_at FROM contract_awards')).toEqual([{ removed_at: null }]);
    expect(await bidders(db)).toHaveLength(2);
    expect((await people(db)).map((row) => row.removed_at)).toEqual([null, null, null]);
  });

  it('stores a bidder whose name has no letters without a people_index row', async () => {
    const { db, site } = await firstLoad();
    (site.details.get('902') as Detail).Description = `${AWARD_902}<p>Apparent bid results:</p><p>1 # $5.00</p><p>2 - $6.00</p>`;
    await ingest(context(db, site.fetch, NEXT_DAY));
    expect(await bidders(db)).toEqual([{ rank: 1, bidder_name: '#', bidder_name_norm: null, bid_cents: 500 }]);
    expect((await people(db)).map((row) => row.role)).toEqual(['awardee']);
  });

  it('marks names with no business suffix unknown and skips an awardee with no letters', async () => {
    const { db, site } = await firstLoad();
    const detail = site.details.get('902') as Detail;
    detail.Description = '<p>Council awarded a contract to Jane Sample.</p><p>Apparent bid results:</p><p>1 Jane Sample $5</p>';
    await ingest(context(db, site.fetch, NEXT_DAY));
    expect((await people(db)).map((row) => [row.name, row.role, row.entity_kind])).toEqual([
      ['Jane Sample', 'awardee', 'unknown'],
      ['Jane Sample', 'bidder', 'unknown'],
    ]);
    detail.Description = '<p>Council awarded a contract to #.</p>';
    await ingest(context(db, site.fetch, DAY_3));
    expect(await rows(db, 'SELECT awardee_name, awardee_name_norm FROM contract_awards')).toEqual([
      { awardee_name: '#', awardee_name_norm: null },
    ]);
    expect(await people(db)).toEqual([]);
  });
});

describe('parseAward', () => {
  it('reads the amount from the award sentence and keeps an abbreviation period', () => {
    expect(
      parseAward('At their February 2, 2026 meeting, council awarded a contract to S.R. Weidema, Inc. in the amount of $2,295,175.38.'),
    ).toEqual({
      awardee: 'S.R. Weidema, Inc.',
      awardCents: 229517538,
      awardedOn: '2026-02-02',
      bidOpenedOn: null,
      text: 'At their February 2, 2026 meeting, council awarded a contract to S.R. Weidema, Inc. in the amount of $2,295,175.38.',
      bidders: [],
    });
    expect(parseAward('Council awarded a contract to Castle Rock Contracting & Tree Service, LLC in the amount of $30,000.')).toMatchObject(
      {
        awardee: 'Castle Rock Contracting & Tree Service, LLC',
        awardCents: 3000000,
        awardedOn: null,
      },
    );
  });

  it('ends the award sentence where the bid results start on the same line', () => {
    const award = parseAward(
      'At their March 2, 2026 meeting, council awarded a contract to Northwest Asphalt, Inc. Apparent bid results of Jan. 20, 2026:\n1. Northwest Asphalt, Inc. $2,617,000.5\n2 Valley Paving, Inc. - $2,700,000',
    );
    expect(award).toMatchObject({
      awardee: 'Northwest Asphalt, Inc.',
      text: 'At their March 2, 2026 meeting, council awarded a contract to Northwest Asphalt, Inc.',
      bidOpenedOn: '2026-01-20',
      bidders: [
        { rank: 1, name: 'Northwest Asphalt, Inc.', cents: 261700050 },
        { rank: 2, name: 'Valley Paving, Inc.', cents: 270000000 },
      ],
    });
  });

  it('returns null with no award sentence, and no bidders with no results line', () => {
    expect(parseAward('Bids due May 21, 2099.\n1 Example $5')).toBeNull();
    expect(parseAward('Council awarded a contract to Example Co.\n1 Example Co. $5')).toMatchObject({
      awardee: 'Example Co.',
      bidders: [],
    });
  });
});
