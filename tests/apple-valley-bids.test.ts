import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appleValleyBids, BASE_URL, SITE, SOURCE_ID } from '../src/ingest/apple-valley-bids.js';
import { civicPlusBidsSource, htmlToText, parseBidDetail } from '../src/ingest/civicplus-bids.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import type { IngestContext } from '../src/ingest/source.js';
import { type Detail, detailHtml, type ListRow, listHtml } from './civicplus-html.js';
import { createTestDb } from './d1.js';

// The production source waits 10 seconds between requests; the tests read the same site with no wait.
const ingest = civicPlusBidsSource({ ...SITE, crawlDelayMs: 0 }, 24).run;

interface FixtureDetail {
  bid_id: number;
  bid_number: string;
  bid_title: string;
  category: string;
  status: string;
  description_html: string;
  publication: string;
  closing: string;
}
const FIXTURE: {
  list: { bid_id: number; category: string; title: string; summary: string; status: string; closes: string }[];
  details: FixtureDetail[];
} = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'apple-valley-bids.json'), 'utf8'));
const NOW = '2026-12-06T15:00:00Z';
const LIST_URL = `${BASE_URL}bids.aspx?CatID=showStatus&txtSort=Category&showAllBids=on`;
const DETAIL_URL = `${BASE_URL}bids.aspx?bidID=`;
const NOTICE: ListRow = {
  bidID: '900',
  category: 'Bid Postings in Official Newspaper',
  title: 'Example Notice of Website Designation',
  summary: 'The city designates its website for transportation bids.',
  status: 'Open',
  closes: 'Upon Contract',
};

function detailOf(fixture: FixtureDetail): Detail {
  return {
    'Bid Number': `${fixture.bid_number}<br>`,
    'Bid Title': fixture.bid_title,
    Category: fixture.category,
    Status: fixture.status,
    Description: fixture.description_html,
    'Publication Date/Time': fixture.publication,
    'Closing Date/Time': fixture.closing,
  };
}

function fakeSite() {
  const state = {
    list: [
      NOTICE,
      ...FIXTURE.list.map(
        (row): ListRow => ({
          bidID: String(row.bid_id),
          category: row.category,
          title: row.title,
          summary: row.summary,
          status: row.status,
          closes: row.closes,
        }),
      ),
    ],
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

describe('apple-valley-bids', () => {
  it('stores the city project number and Quest CDN project number, and skips the newspaper notices', async () => {
    const db = createTestDb();
    const site = fakeSite();
    expect(await ingest(context(db, site.fetch, NOW))).toEqual({ done: true, cursor: null, rowsChanged: 2 });
    expect(site.requests).toEqual([LIST_URL, `${DETAIL_URL}901`, `${DETAIL_URL}902`]);
    expect(await rows(db, 'SELECT * FROM opportunities ORDER BY source_record_id')).toEqual([
      expect.objectContaining({
        source_id: SOURCE_ID,
        source_record_id: '901',
        agency_id: 'city-apple-valley',
        city_name: 'Apple Valley',
        county_fips: '27037',
        title: 'Example Fairway Mower',
        description:
          'ADVERTISEMENT FOR BIDS CITY OF EXAMPLE VALLEY, MINNESOTA Sealed bids will be received until 2:00 p.m., (CST) Monday, December 7, 2099, at the office of the City Clerk...',
        category: 'Equipment and Vehicles',
        agency_number: null,
        questcdn_id: null,
        status: 'open',
        due_at: '2099-12-07T20:00:00Z',
      }),
      expect.objectContaining({
        source_record_id: '902',
        agency_id: 'city-apple-valley',
        title: 'City Project 2099-105 Street Improvements',
        description:
          'ADVERTISEMENT FOR BIDS\nSealed bids will be received electronically through Quest CDN until 10:00 a.m. on May 5, 2099. The Quest CDN project number is 99999999.',
        solicitation_type: 'bid',
        category: 'Streets, Pathways, & Utilities',
        agency_number: 'City Project 2099-105',
        questcdn_id: '99999999',
        status: 'closed',
        posted_at: '2099-04-10T06:00:00Z',
        due_at: '2099-05-05T15:00:00Z',
        contact: null,
        documents: null,
      }),
    ]);
  });

  // samples/apple-valley-bids/bid-160.html writes the engineer's address with a script, which is dropped.
  it('leaves no dangling "or" where a hidden e-mail address was dropped', () => {
    const page = readFileSync(join(import.meta.dirname, '..', 'samples', 'apple-valley-bids', 'bid-160.html'), 'utf8');
    const description = htmlToText(parseBidDetail(page).get('Description') ?? '') ?? '';
    expect(description).toContain('Direct inquiries to the Project Engineer, Jodie Scheidt, at (952)953-2426. No bidder questions');
    expect(description).not.toMatch(/\b(or|at)\s*\./);
    expect(description).not.toContain('@');
    // samples/apple-valley-bids/bid-169.html: the address sits mid-sentence, so only the address goes.
    const midSentence = readFileSync(join(import.meta.dirname, '..', 'samples', 'apple-valley-bids', 'bid-169.html'), 'utf8');
    const text = htmlToText(parseBidDetail(midSentence).get('Description') ?? '') ?? '';
    expect(text).toContain('via email at or by phone at (952) 953-2320.');
    expect(text).not.toMatch(/ {2}/);
  });

  it('registers a daily source that honors the 10-second crawl delay and skips only the newspaper notices', () => {
    expect(appleValleyBids).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
    expect(SITE.crawlDelayMs).toBe(10_000);
    const bid = { bidId: '901', category: 'Building Projects', title: 'Example', summary: null, status: 'Open', closes: '' };
    expect(SITE.skip(bid)).toBe(false);
    expect(SITE.skip({ ...bid, category: 'Bid Postings in Official Newspaper' })).toBe(true);
  });
});
