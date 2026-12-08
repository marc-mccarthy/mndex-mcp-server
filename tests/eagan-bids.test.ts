import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { eaganBids, PAGE_URL, pageModified, parseEntries, parseEntry, SOURCE_ID, toAward, toCents } from '../src/ingest/eagan-bids.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

const FIXTURE: { page_html: string } = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'eagan-bids.json'), 'utf8'));
const NOW = '2099-11-20T15:00:00Z';
const NEXT_DAY = '2099-11-21T15:00:00Z';

function fakeSite() {
  const state = { html: FIXTURE.page_html, status: 200, requests: [] as string[] };
  const fetch: SourceFetch = async (url) => {
    state.requests.push(url);
    if (state.status !== 200) return new Response('error', { status: state.status });
    return new Response(state.html);
  };
  return Object.assign(state, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, now: string, queries = 900): IngestContext {
  return { db, fetch, now, cursor: null, firstLoad: true, budget: { deadline: Date.now() + 60_000, queriesLeft: queries } };
}

const row = (db: D1Database, table: string, id: string) =>
  db.prepare(`SELECT * FROM ${table} WHERE source_record_id = ?`).bind(id).first<Record<string, unknown>>();

const awardees = async (db: D1Database) =>
  (
    await db
      .prepare(
        "SELECT name, name_norm, entity_kind, role, source_id, source_as_of FROM people_index WHERE record_table = 'contract_awards' ORDER BY name",
      )
      .all()
  ).results;

async function firstLoad() {
  const db = createTestDb();
  const site = fakeSite();
  const result = await eaganBids.run(context(db, site.fetch, NOW));
  return { db, site, result };
}

describe('eagan-bids', () => {
  it('stores each entry as a bid and each award with its awardee', async () => {
    const { db, site, result } = await firstLoad();
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 7 });
    expect(site.requests).toEqual([PAGE_URL]);
    expect(await row(db, 'opportunities', '99-06')).toMatchObject({
      source_id: SOURCE_ID,
      fetched_at: NOW,
      source_as_of: '2099-11-18T00:00:00Z',
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
      agency_id: 'city-eagan',
      title: '2099 Example Pavement Rejuvenator (Area 2)',
      solicitation_type: 'bid',
      agency_number: '99-06',
      status: 'awarded',
      due_text: '2099-08-06',
      city_name: 'Eagan',
      county_fips: '27037',
      detail_url: PAGE_URL,
      documents: JSON.stringify([{ title: 'Ad for Bid', url: 'https://cityofeagan.com/images/PublicWorks/Eng/99-06AdforBid.pdf' }]),
    });
    expect(await row(db, 'contract_awards', '99-06')).toMatchObject({
      source_as_of: '2099-11-18T00:00:00Z',
      agency_id: 'city-eagan',
      title: '2099 Example Pavement Rejuvenator (Area 2)',
      contract_number: '99-06',
      opportunity_source_record_id: '99-06',
      awardee_name: 'Example Asphalt Sealers, LLC',
      awardee_name_norm: 'EXAMPLE ASPHALT SEALERS',
      award_cents: 11684137,
      awarded_on: '2099-10-06',
      bid_opened_on: '2099-08-06',
      award_text: expect.stringMatching(/^Bids were received on August 6, 2099 .* \$116,841\.37\.$/),
    });
    expect(await row(db, 'contract_awards', '99-07')).toMatchObject({
      title: 'Example Pond JP-13 & JP-13.1 Improvements',
      awardee_name: 'Example Waterproofing Company, Inc. DBA Example Specialty Contractors',
      award_cents: 34767085,
      awarded_on: '2099-09-15',
      bid_opened_on: '2099-09-10',
    });
    expect(await row(db, 'opportunities', '99-17')).toMatchObject({ documents: null, status: 'awarded' });
    expect(await row(db, 'opportunities', '99-20')).toMatchObject({
      title: 'Example Well House Roof',
      status: 'closed',
      due_text: '2099-11-12',
    });
    expect(await row(db, 'contract_awards', '99-20')).toBeNull();
    expect(await awardees(db)).toEqual([
      expect.objectContaining({ name: 'Example Asphalt Sealers, LLC', entity_kind: 'business', role: 'awardee', source_id: SOURCE_ID }),
      expect.objectContaining({ name: 'Example Pipe Services', source_as_of: '2099-11-18T00:00:00Z' }),
      expect.objectContaining({ name: 'Example Waterproofing Company, Inc. DBA Example Specialty Contractors' }),
    ]);
  });

  it('registers a daily source', () => {
    expect(eaganBids).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
  });

  it('changes nothing on a rerun of the same page', async () => {
    const { db, site } = await firstLoad();
    expect(await eaganBids.run(context(db, site.fetch, NEXT_DAY))).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(await row(db, 'contract_awards', '99-06')).toMatchObject({ fetched_at: NEXT_DAY, changed_at: NOW });
    expect(await awardees(db)).toHaveLength(3);
  });

  it('records a new award and replaces a changed awardee in people_index', async () => {
    const { db, site } = await firstLoad();
    site.html = site.html
      .replace(
        'Example Well House Roof.',
        'Example Well House Roof. On December 1, 2099 the City Council awarded the contract to Example Roofing Inc for the base bid in the amount of $9,500.',
      )
      .replace('Example Pipe Services', 'Example Sewer Pros');
    expect((await eaganBids.run(context(db, site.fetch, NEXT_DAY))).rowsChanged).toBe(3);
    expect(await row(db, 'opportunities', '99-20')).toMatchObject({ status: 'awarded', changed_at: NEXT_DAY });
    expect(await row(db, 'contract_awards', '99-20')).toMatchObject({
      awardee_name: 'Example Roofing Inc',
      award_cents: 950000,
      first_seen_at: NEXT_DAY,
    });
    expect((await awardees(db)).map((person) => person.name)).toEqual([
      'Example Asphalt Sealers, LLC',
      'Example Roofing Inc',
      'Example Sewer Pros',
      'Example Waterproofing Company, Inc. DBA Example Specialty Contractors',
    ]);
  });

  it('keeps entries that drop off the page', async () => {
    const { db, site } = await firstLoad();
    site.html = site.html.replace(/<li>[^<]*<a href="\/images\/PublicWorks\/Eng\/99-06AdforBid.pdf">[\s\S]*?<\/li>/, '');
    expect((await eaganBids.run(context(db, site.fetch, NEXT_DAY))).rowsChanged).toBe(0);
    expect(await row(db, 'opportunities', '99-06')).toMatchObject({ removed_at: null, fetched_at: NOW });
    expect(await row(db, 'contract_awards', '99-06')).toMatchObject({ removed_at: null });
  });

  it('accepts an empty list', async () => {
    const site = fakeSite();
    site.html = site.html.replace(/<ul>[\s\S]*<\/ul>/, '<ul></ul>');
    expect(await eaganBids.run(context(createTestDb(), site.fetch, NOW))).toEqual({ done: true, cursor: null, rowsChanged: 0 });
  });

  it('reads the real page', () => {
    const html = readFileSync(join(import.meta.dirname, '..', 'samples', 'eagan-bids', 'rfp.html'), 'utf8');
    const entries = parseEntries(html) ?? [];
    expect(entries.map((entry) => entry.contract)).toEqual([
      '27-06',
      '27-05',
      '26-17',
      '24-10',
      '26-02',
      '26-01',
      '26-12',
      '26-07',
      '25-17',
    ]);
    expect(entries[2]).toMatchObject({
      title: 'Cedar Grove Parking Garage Repairs',
      receivedOn: '2026-09-10',
      award: { awardedOn: '2026-09-15', awardee: 'Western Waterproofing Company, Inc. DBA Western Specialty Contractors', cents: 34767085 },
    });
    expect(entries[3].adForBidUrl).toBe('https://cityofeagan.com/images/24-10AdforBid.pdf');
    expect(entries[7].title).toBe('Wetland BP-12 and Ponds JP-13 & JP-13.1 & Channel JP-65.3 to JP-13 Improvements');
    expect(entries[8]).toMatchObject({ adForBidUrl: null, award: { awardee: 'Pipe Services', cents: 5132000, awardedOn: '2025-10-07' } });
    expect(pageModified(html)).toBe('2026-11-18T00:00:00Z');
  });

  it('reads odd entries, amounts and dates', () => {
    expect(parseEntry('City Contract 99-01, Example Fence.')).toMatchObject({
      contract: '99-01',
      title: 'Example Fence',
      receivedOn: null,
      award: null,
    });
    expect(
      parseEntry(
        'City Contract 99-02, Example Lot. On Smarch 3, 2099 the City Council awarded the contract to Jane Example for the base bid in the amount of $1,200',
      ),
    ).toMatchObject({ award: { awardedOn: null, awardee: 'Jane Example', cents: 120000 } });
    expect(toCents('3,803,700.55')).toBe(380370055);
    expect(toAward(parseEntry('City Contract 99-03, Example.'))).toBeNull();
    expect(pageModified('<p>no date</p>')).toBeNull();
    expect(pageModified('"dateModified":"soon"')).toBeNull();
    expect(parseEntries('<p>Moved.</p>')).toBeNull();
  });

  it('stores an awardee whose name normalizes to nothing without a people_index row', async () => {
    const site = fakeSite();
    site.html = site.html.replace('Example Pipe Services', '...');
    const db = createTestDb();
    await eaganBids.run(context(db, site.fetch, NOW));
    expect(await row(db, 'contract_awards', '99-17')).toMatchObject({ awardee_name: '...', awardee_name_norm: null });
    expect(await awardees(db)).toHaveLength(2);
  });

  it('refuses an entry with no contract number, a page with no list and an HTTP error', async () => {
    expect(() => parseEntry('Bids were received on May 1, 2099 for the Example Shed.')).toThrow(
      'no City Contract number in "Bids were received',
    );
    expect(() => parseEntry('<b></b>')).toThrow('no City Contract number in ""');
    const moved = fakeSite();
    moved.html = '<p>Moved.</p>';
    await expect(eaganBids.run(context(createTestDb(), moved.fetch, NOW))).rejects.toThrow(
      'the page has no "Bids Previously Received" list',
    );
    const down = fakeSite();
    down.status = 503;
    await expect(eaganBids.run(context(createTestDb(), down.fetch, NOW))).rejects.toThrow(`${PAGE_URL} answered HTTP 503`);
  });

  it('waits for budget before reading anything', async () => {
    const site = fakeSite();
    expect(await eaganBids.run(context(createTestDb(), site.fetch, NOW, 0))).toEqual({ done: false, cursor: null, rowsChanged: 0 });
    expect(site.requests).toEqual([]);
  });
});
