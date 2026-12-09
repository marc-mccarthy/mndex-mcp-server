import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { civicPlusBidsSource } from '../src/ingest/civicplus-bids.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { BASE_URL, lakevilleBids, SITE, SOURCE_ID } from '../src/ingest/lakeville-bids.js';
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
  related_documents: string[];
}
const FIXTURE: {
  list: { bid_id: number; title: string; category: string; status: string; closes: string }[];
  details: FixtureDetail[];
} = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'lakeville-bids.json'), 'utf8'));
const NOW = '2026-12-06T15:00:00Z';
const NEXT_DAY = '2026-12-07T15:00:00Z';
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
    'Related Documents': fixture.related_documents.map((href) => ({ title: 'Bid Documents', href })),
  };
}

function fakeSite() {
  const state = {
    list: FIXTURE.list.map((row): ListRow => ({ ...row, bidID: String(row.bid_id), summary: '' })),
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

describe('lakeville-bids', () => {
  it('stores each bid with the Bid Number row as its agency number', async () => {
    const db = createTestDb();
    const site = fakeSite();
    expect(await ingest(context(db, site.fetch, NOW))).toEqual({ done: true, cursor: null, rowsChanged: 1 });
    expect(site.requests).toEqual([LIST_URL, `${DETAIL_URL}901`]);
    expect(await rows(db, 'SELECT * FROM opportunities')).toEqual([
      expect.objectContaining({
        source_id: SOURCE_ID,
        source_record_id: '901',
        first_seen_at: NOW,
        removed_at: null,
        agency_id: 'city-lakeville',
        city_name: 'Lakeville',
        county_fips: '27037',
        title: 'Example Ground Storage Tank Rehabilitation',
        description: 'Sealed bids will be received for an example tank rehabilitation.',
        solicitation_type: 'bid',
        category: 'Public Works',
        agency_number: '99-11',
        status: 'closed',
        status_raw: 'Closed',
        posted_at: '2099-01-16T06:00:00Z',
        due_at: '2099-02-05T16:30:00Z',
        due_text: null,
        detail_url: `${DETAIL_URL}901`,
        documents: JSON.stringify([{ title: 'Bid Documents', url: `${BASE_URL}DocumentCenter/View/99506` }]),
      }),
    ]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM contract_awards')).toEqual([{ n: 0 }]);
  });

  it('registers a daily source that honors the 10-second crawl delay and skips nothing', () => {
    expect(lakevilleBids).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
    expect(SITE.crawlDelayMs).toBe(10_000);
    expect(SITE.bidNumber).toBeUndefined();
    expect(SITE.skip({ bidId: '901', category: 'Public Works', title: 'Example', summary: null, status: 'Open', closes: '' })).toBe(false);
  });

  it('leaves a closed, unchanged bid alone the next day and marks a bid gone from the list removed', async () => {
    const db = createTestDb();
    const site = fakeSite();
    await ingest(context(db, site.fetch, NOW));
    site.requests.length = 0;
    expect(await ingest(context(db, site.fetch, NEXT_DAY))).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(site.requests).toEqual([LIST_URL]);
    site.list.push({ ...site.list[0], bidID: '902', title: 'Second Example' });
    await ingest(context(db, site.fetch, NEXT_DAY));
    site.list.shift();
    expect(await ingest(context(db, site.fetch, '2026-12-08T15:00:00Z'))).toMatchObject({ rowsChanged: 1 });
    expect(await rows(db, 'SELECT source_record_id, removed_at, agency_number FROM opportunities ORDER BY 1')).toEqual([
      { source_record_id: '901', removed_at: '2026-12-08T15:00:00Z', agency_number: '99-11' },
      { source_record_id: '902', removed_at: null, agency_number: null },
    ]);
  });
});
