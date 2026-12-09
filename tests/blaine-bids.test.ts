import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BASE_URL, blaineBids, SITE, SOURCE_ID } from '../src/ingest/blaine-bids.js';
import { civicPlusBidsSource } from '../src/ingest/civicplus-bids.js';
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
  bid_recipient: string;
  description_html: string;
  publication: string;
  publication_information: string;
  closing: string;
  submittal_information: string;
  contact_person: string;
  download_available: string;
  fee: string;
  plan_spec_available: string;
  related_documents: string[];
}
const FIXTURE: {
  list: { bid_id: number; category: string; title: string; bid_no: string; status: string; closes: string }[];
  details: FixtureDetail[];
} = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'blaine-bids.json'), 'utf8'));
const NOW = '2026-12-06T15:00:00Z';
const LIST_URL = `${BASE_URL}bids.aspx?CatID=showStatus&txtSort=Category&showAllBids=on`;
const DETAIL_URL = `${BASE_URL}bids.aspx?bidID=`;

function detailOf(fixture: FixtureDetail): Detail {
  return {
    'Bid Number': `${fixture.bid_number}<br>`,
    'Bid Title': fixture.bid_title,
    Category: fixture.category,
    Status: fixture.status,
    'Bid Recipient': fixture.bid_recipient,
    Description: fixture.description_html,
    'Publication Date/Time': fixture.publication,
    'Publication Information': fixture.publication_information,
    'Closing Date/Time': fixture.closing,
    'Submittal Information': fixture.submittal_information,
    'Contact Person': fixture.contact_person,
    'Download Available': fixture.download_available,
    Fee: fixture.fee,
    'Plan & Spec Available': fixture.plan_spec_available,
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
        bidNo: row.bid_no,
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

describe('blaine-bids', () => {
  it('reads a list row with a Bid No. line and stores the bid number, QuestCDN id and contact', async () => {
    const db = createTestDb();
    const site = fakeSite();
    expect(await ingest(context(db, site.fetch, NOW))).toEqual({ done: true, cursor: null, rowsChanged: 1 });
    expect(site.requests).toEqual([LIST_URL, `${DETAIL_URL}901`]);
    expect(await rows(db, 'SELECT * FROM opportunities')).toEqual([
      expect.objectContaining({
        source_id: SOURCE_ID,
        source_record_id: '901',
        agency_id: 'city-blaine',
        city_name: 'Blaine',
        county_fips: '27003',
        title: 'Example Tree Removal Project',
        description: 'Sealed bids will be received for an example tree removal contract.',
        category: 'Public Works',
        agency_number: '99-30',
        questcdn_id: '99999999',
        status: 'closed',
        posted_at: '2099-04-10T05:00:00Z',
        due_at: '2099-04-30T20:00:00Z',
        contact: 'Example Forester, forester@example.org, Ph 555-555-0100',
        documents: JSON.stringify([{ title: 'Bid Documents', url: `${BASE_URL}DocumentCenter/View/99001` }]),
      }),
    ]);
  });

  it('takes the QuestCDN id from the description and drops the hidden-email script and its warning', async () => {
    const db = createTestDb();
    const site = fakeSite();
    const detail = site.details.get('901') as Detail;
    delete detail['Plan & Spec Available'];
    detail.Description = `<p>The Owner&rsquo;s office. Contact: <script language="javascript" type="text/javascript">document.write('a'+'@'+'example.org')</script><noscript><em class="alert">For security reasons, you must enable JavaScript to view this E-mail address.</em></noscript></p>
      <p>ELECTRONIC COPIES at QuestCDN.com (eBiDoc #10145762).</p>`;
    await ingest(context(db, site.fetch, NOW));
    expect(await rows(db, 'SELECT description, questcdn_id FROM opportunities')).toEqual([
      { description: 'The Owner’s office. Contact:\nELECTRONIC COPIES at QuestCDN.com (eBiDoc #10145762).', questcdn_id: '10145762' },
    ]);
  });

  it('stores no QuestCDN id when neither Plan & Spec nor the description names one', async () => {
    const db = createTestDb();
    const site = fakeSite();
    (site.details.get('901') as Detail)['Plan & Spec Available'] = 'At Blaine Public Works for $5.00.';
    await ingest(context(db, site.fetch, NOW));
    expect(await rows(db, 'SELECT questcdn_id FROM opportunities')).toEqual([{ questcdn_id: null }]);
  });

  it('registers a daily source that honors the 10-second crawl delay and skips nothing', () => {
    expect(blaineBids).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
    expect(SITE.crawlDelayMs).toBe(10_000);
    expect(SITE.skip({ bidId: '901', category: 'Public Works', title: 'Example', summary: null, status: 'Open', closes: '' })).toBe(false);
  });
});
