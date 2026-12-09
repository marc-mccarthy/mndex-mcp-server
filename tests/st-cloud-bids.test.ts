import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { civicPlusBidsSource } from '../src/ingest/civicplus-bids.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import type { IngestContext } from '../src/ingest/source.js';
import { BASE_URL, SITE, SOURCE_ID, stCloudBids } from '../src/ingest/st-cloud-bids.js';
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
  submittal_information: string;
  contact_person: string;
  related_documents: string[];
}
const FIXTURE: {
  list: { bid_id: number; category: string; title: string; bid_no: string | null; status: string; closes: string }[];
  details: FixtureDetail[];
} = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'st-cloud-bids.json'), 'utf8'));
const NOW = '2026-12-06T15:00:00Z';
const LIST_URL = `${BASE_URL}bids.aspx?CatID=showStatus&txtSort=Category&showAllBids=on`;
const DETAIL_URL = `${BASE_URL}bids.aspx?bidID=`;

function detailOf(fixture: FixtureDetail): Detail {
  return {
    'Bid Number': `${fixture.bid_number}<br>`,
    'Bid Title': fixture.bid_title,
    Category: fixture.category,
    Status: fixture.status,
    Description: fixture.description_html,
    'Publication Date/Time': fixture.publication,
    'Closing Date/Time': fixture.closing,
    'Submittal Information': fixture.submittal_information,
    'Contact Person': fixture.contact_person,
    'Related Documents': fixture.related_documents.map((href) => ({ title: 'Bid Documents', href })),
  };
}

function fakeSite() {
  const state = {
    list: FIXTURE.list.map(
      (row): ListRow => ({
        bidID: String(row.bid_id),
        category: row.category,
        title: row.title,
        ...(row.bid_no === null ? {} : { bidNo: row.bid_no }),
        summary: 'Example teaser',
        status: row.status,
        closes: row.closes,
      }),
    ),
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

describe('st-cloud-bids', () => {
  it('stores the Bid Number, the QuestCDN project number and a list-only RFP', async () => {
    const db = createTestDb();
    const site = fakeSite();
    expect(await ingest(context(db, site.fetch, NOW))).toEqual({ done: true, cursor: null, rowsChanged: 2 });
    expect(site.requests).toEqual([LIST_URL, `${DETAIL_URL}902`, `${DETAIL_URL}901`]);
    expect(await rows(db, 'SELECT * FROM opportunities ORDER BY source_record_id')).toEqual([
      expect.objectContaining({
        source_id: SOURCE_ID,
        source_record_id: '901',
        agency_id: 'city-st-cloud',
        city_name: 'St. Cloud',
        county_fips: '27145',
        title: 'Example Building Remodel',
        description:
          'Digital copies of the Contract Documents can be obtained at QuestCDN.com by inputting QuestCDN project number 99999999.',
        solicitation_type: 'bid',
        category: 'City Facilities',
        agency_number: '99999999',
        questcdn_id: '99999999',
        status: 'closed',
        posted_at: '2099-06-26T18:15:00Z',
        due_at: '2099-07-16T19:00:00Z',
        contact: 'Example Planner, Example City, 100 Example St., Example, MN 00000, (555) 555-0100',
        documents: null,
      }),
      expect.objectContaining({
        source_record_id: '902',
        agency_id: 'city-st-cloud',
        title: 'Example Mowing Services 2099-2101',
        description: 'Example teaser',
        solicitation_type: 'rfp',
        category: 'Requests for Proposals/Qualifications',
        agency_number: null,
        questcdn_id: null,
        status: 'awarded',
        due_at: '2099-03-01T05:59:00Z',
      }),
    ]);
  });

  it('reads a bid listed under several categories once', async () => {
    const db = createTestDb();
    const site = fakeSite();
    site.list.push({ ...site.list[0], category: 'Public Works' });
    expect(await ingest(context(db, site.fetch, NOW))).toEqual({ done: true, cursor: null, rowsChanged: 2 });
    expect(site.requests).toEqual([LIST_URL, `${DETAIL_URL}902`, `${DETAIL_URL}901`]);
    expect(await rows(db, 'SELECT source_record_id, category FROM opportunities ORDER BY source_record_id')).toEqual([
      { source_record_id: '901', category: 'City Facilities' },
      { source_record_id: '902', category: 'Requests for Proposals/Qualifications' },
    ]);
  });

  it('registers a daily source that honors the 10-second crawl delay and skips nothing', () => {
    expect(stCloudBids).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
    expect(SITE.crawlDelayMs).toBe(10_000);
    expect(SITE.skip({ bidId: '901', category: 'City Facilities', title: 'Example', summary: null, status: 'Closed', closes: '' })).toBe(
      false,
    );
  });
});
