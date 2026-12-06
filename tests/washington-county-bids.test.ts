import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BIDS_PER_RUN,
  civicPlusBidsSource,
  htmlToText,
  type ListedBid,
  needsDetail,
  parseBidDetail,
  parseBidList,
  toOpportunity,
} from '../src/ingest/civicplus-bids.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import type { IngestContext } from '../src/ingest/source.js';
import { BASE_URL, SITE, SOURCE_ID, washingtonCountyBids } from '../src/ingest/washington-county-bids.js';
import { createTestDb } from './d1.js';

// The production source waits 10 seconds between requests; the tests read the same site with no wait.
const ingestWashingtonCountyBids = civicPlusBidsSource({ ...SITE, crawlDelayMs: 0 }, 24).run;

const FIXTURE = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'washington-county-bids.json'), 'utf8'));
const NOW = '2026-12-06T15:00:00Z';
const NEXT_DAY = '2026-12-07T15:00:00Z';
const LIST_URL = `${BASE_URL}bids.aspx?CatID=showStatus&txtSort=Category&showAllBids=on`;
const DETAIL_URL = `${BASE_URL}bids.aspx?bidID=`;

interface FixtureListRow {
  category: string;
  bidID: string;
  title: string;
  summary: string;
  status: string;
  closes: string;
}
type Detail = Record<string, unknown>;

// The CivicPlus markup, as on washingtoncountymn.gov and maplegrovemn.gov (samples/washington-county-bids/).
function listRowHtml(row: FixtureListRow): string {
  const readOn =
    row.summary === ''
      ? ''
      : ` [<a href="bids.aspx?bidID=${row.bidID}" aria-label="Read on: ${row.title}">Read on<span class="visuallyHidden">: ${row.title}</span></a>]`;
  return `<div class="listItemsRow bid">
	<div class="bidTitle" style="vertical-align: top">
		<span><a href="bids.aspx?bidID=${row.bidID}">${row.title}</a></span><br>
		<span>${row.summary}${readOn}</span>
	</div>
	<div class="bidStatus">
	<div>		<span id="BidStatus${row.bidID}">Status:</span><br>		<span id="BidCloses${row.bidID}">Closes:</span>
	</div>	<div>		<span>${row.status}</span><br>		<span>${row.closes}</span>
	</div>
	</div>
</div>`;
}

function listHtml(rows: FixtureListRow[]): string {
  const categories = [...new Set(rows.map((row) => row.category))];
  const sections = categories.map((category) => {
    const inCategory = rows.filter((row) => row.category === category);
    return `<div class="bidsHeader listHeader">
		<span>${category}</span>
		<span>${inCategory.length} Bids</span>
</div>${inCategory.map(listRowHtml).join('')}`;
  });
  return `<html><body><div class="bidItems listItems">${sections.join('')}</div></body></html>`;
}

function detailHtml(detail: Detail): string {
  const summaryRow = (label: string) => `<tr>
	<td style="width:18%"><span class="BidDetail"><strong>${label}:</strong></span></td>
	<td style="width:42%"><span class="BidDetailSpec">${detail[label]}${label === 'Bid Title' ? '<br>' : ''}</span></td>
</tr>`;
  const value = (label: string) => {
    if (label !== 'Related Documents') return String(detail[label]);
    const links = (detail[label] as { title: string; href: string }[]).map(
      (doc) => `<a target=_blank href=${doc.href}>${doc.title}</a><br>\n`,
    );
    return `<div class="relatedDocuments">${links.join('')}</div>`;
  };
  const detailRow = (label: string) => `<tr>
	<td style="background-color:rgb(255" >
		<span class="BidListHeader">${label}:</span>
	</td>
</tr>
<tr>
	<td ><span class="BidDetail">${value(label)}</span>
</tr>`;
  const summaryLabels = ['Bid Title', 'Category', 'Status'];
  const detailLabels = Object.keys(detail).filter((label) => label !== 'bidID' && !summaryLabels.includes(label));
  return `<table summary="Bid details">${summaryLabels.map(summaryRow).join('')}</table>
<table summary="Bid Details">${detailLabels.map(detailRow).join('')}</table>`;
}

const clone = <T>(value: T): T => structuredClone(value);

function fakeSite() {
  const state = {
    list: clone(FIXTURE.list) as FixtureListRow[],
    details: new Map<string, Detail>([[FIXTURE.detail.bidID, clone(FIXTURE.detail)]]),
    statuses: new Map<string, number>(),
    rawDetails: new Map<string, string>(),
    requests: [] as string[],
  };
  const fetch: SourceFetch = async (url) => {
    state.requests.push(url);
    const status = state.statuses.get(url);
    if (status !== undefined) return new Response('error', { status });
    if (url === LIST_URL) return new Response(listHtml(state.list));
    if (url.startsWith(DETAIL_URL)) {
      const id = url.slice(DETAIL_URL.length);
      const raw = state.rawDetails.get(id);
      if (raw !== undefined) return new Response(raw);
      const detail = state.details.get(id);
      return detail === undefined ? new Response('not found', { status: 404 }) : new Response(detailHtml(detail));
    }
    throw new Error(`unexpected request ${url}`);
  };
  return Object.assign(state, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, now: string, cursor: string | null, queries = 900): IngestContext {
  return { db, fetch, now, cursor, firstLoad: cursor === null, budget: { deadline: Date.now() + 60_000, queriesLeft: queries } };
}

async function rows<T = Record<string, unknown>>(db: D1Database, sql: string): Promise<T[]> {
  return (await db.prepare(sql).all<T>()).results;
}

async function opportunity(db: D1Database, id: string) {
  return (await rows(db, `SELECT * FROM opportunities WHERE source_record_id = '${id}'`))[0];
}

function listed(id: string, overrides: Partial<FixtureListRow> = {}): FixtureListRow {
  return {
    category: 'Washington County Public Works',
    bidID: id,
    title: `Bid ${id}`,
    summary: '',
    status: 'Closed',
    closes: '1/5/2026 2:00 PM',
    ...overrides,
  };
}

async function firstLoad() {
  const db = createTestDb();
  const site = fakeSite();
  const result = await ingestWashingtonCountyBids(context(db, site.fetch, NOW, null));
  return { db, site, result };
}

describe('washington-county-bids', () => {
  it('stores each solicitation from its detail page and skips vendor notices', async () => {
    const { db, site, result } = await firstLoad();
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 1 });
    expect(site.requests).toEqual([LIST_URL, `${DETAIL_URL}9901`]);
    expect(await opportunity(db, '9901')).toMatchObject({
      source_id: SOURCE_ID,
      fetched_at: NOW,
      source_as_of: null,
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
      agency_id: 'county-washington',
      title: 'Bid for Example Road Resurfacing',
      description: 'Requests for bids are being solicited for mill and overlay on an example county road in the City of Example.',
      solicitation_type: 'bid',
      category: 'Washington County Public Works',
      status: 'open',
      status_raw: 'Open',
      posted_at: '2026-12-07T14:00:00Z',
      due_at: '2027-01-12T20:00:00Z',
      due_text: null,
      contact: null,
      detail_url: 'https://washingtoncountymn.gov/bids.aspx?bidID=9901',
      documents: JSON.stringify([
        { title: 'Bid for Example Road Resurfacing (PDF)', url: 'https://washingtoncountymn.gov/DocumentCenter/View/99999' },
      ]),
    });
    expect(await rows(db, 'SELECT source_record_id FROM opportunities')).toEqual([{ source_record_id: '9901' }]);
  });

  it('skips equipment auctions', async () => {
    const db = createTestDb();
    const site = fakeSite();
    site.list.push(listed('9903', { title: 'Equipment for Auction - 2006 Example Tractor', status: 'Open' }));
    await ingestWashingtonCountyBids(context(db, site.fetch, NOW, null));
    expect(site.requests).not.toContain(`${DETAIL_URL}9903`);
    expect(await opportunity(db, '9903')).toBeUndefined();
  });

  it('registers a daily source that honors the 10-second crawl delay', () => {
    expect(washingtonCountyBids).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
    expect(SITE.crawlDelayMs).toBe(10_000);
  });

  it('rereads open bids daily and leaves unchanged rows alone', async () => {
    const { db, site } = await firstLoad();
    site.requests.length = 0;
    const result = await ingestWashingtonCountyBids(context(db, site.fetch, NEXT_DAY, null));
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(site.requests).toEqual([LIST_URL, `${DETAIL_URL}9901`]);
    expect(await opportunity(db, '9901')).toMatchObject({ fetched_at: NEXT_DAY, changed_at: NOW });
  });

  it('rereads a closed bid only when its list row changes', async () => {
    const { db, site } = await firstLoad();
    site.list[0].status = 'Closed';
    site.details.set('9901', { ...FIXTURE.detail, Status: 'Closed' });
    await ingestWashingtonCountyBids(context(db, site.fetch, NEXT_DAY, null));
    expect(await opportunity(db, '9901')).toMatchObject({ status: 'closed', changed_at: NEXT_DAY });
    site.requests.length = 0;
    await ingestWashingtonCountyBids(context(db, site.fetch, '2026-12-08T15:00:00Z', null));
    expect(site.requests).toEqual([LIST_URL]);
    site.list[0].status = 'Cancelled';
    site.details.set('9901', { ...FIXTURE.detail, Status: 'Cancelled' });
    const result = await ingestWashingtonCountyBids(context(db, site.fetch, '2026-12-09T15:00:00Z', null));
    expect(result.rowsChanged).toBe(1);
    expect(await opportunity(db, '9901')).toMatchObject({ status: 'cancelled', status_raw: 'Cancelled' });
  });

  it('does not reread bids already read in the same pass', async () => {
    const { db, site } = await firstLoad();
    site.requests.length = 0;
    await ingestWashingtonCountyBids(context(db, site.fetch, NOW, JSON.stringify({ passStartedAt: NOW })));
    expect(site.requests).toEqual([LIST_URL]);
  });

  it('marks bids gone from the list removed and restores them when they return', async () => {
    const { db, site } = await firstLoad();
    const kept = site.list;
    site.list = [listed('9904')];
    site.details.set('9904', { ...clone(FIXTURE.detail), bidID: '9904', 'Bid Title': 'Bid 9904', Status: 'Closed' });
    const removed = await ingestWashingtonCountyBids(context(db, site.fetch, NEXT_DAY, null));
    expect(removed.rowsChanged).toBe(2);
    expect(await opportunity(db, '9901')).toMatchObject({ removed_at: NEXT_DAY });
    site.list = kept;
    site.list[0].status = 'Closed';
    site.details.set('9901', { ...FIXTURE.detail, Status: 'Closed' });
    await ingestWashingtonCountyBids(context(db, site.fetch, '2026-12-08T15:00:00Z', null));
    expect(await opportunity(db, '9901')).toMatchObject({ removed_at: null, status: 'closed' });
    expect(await opportunity(db, '9904')).toMatchObject({ removed_at: '2026-12-08T15:00:00Z' });
  });

  it('stores a bid from its list row when the detail page is gone', async () => {
    const db = createTestDb();
    const site = fakeSite();
    site.list.push(listed('9905', { summary: 'Snow &amp; ice removal for county lots...', closes: 'Upon Contract' }));
    await ingestWashingtonCountyBids(context(db, site.fetch, NOW, null));
    expect(await opportunity(db, '9905')).toMatchObject({
      title: 'Bid 9905',
      description: 'Snow & ice removal for county lots...',
      status: 'closed',
      posted_at: null,
      due_at: null,
      due_text: 'Upon Contract',
      documents: null,
    });
  });

  it('refuses an empty or missing list', async () => {
    const db = createTestDb();
    const site = fakeSite();
    site.list = [];
    await expect(ingestWashingtonCountyBids(context(db, site.fetch, NOW, null))).rejects.toThrow('the all-bids list has no bids');
    site.statuses.set(LIST_URL, 404);
    await expect(ingestWashingtonCountyBids(context(db, site.fetch, NOW, null))).rejects.toThrow('the all-bids list has no bids');
  });

  it('fails on an HTTP error or a detail page in an unknown layout', async () => {
    const db = createTestDb();
    const site = fakeSite();
    site.statuses.set(`${DETAIL_URL}9901`, 503);
    await expect(ingestWashingtonCountyBids(context(db, site.fetch, NOW, null))).rejects.toThrow(
      `${SOURCE_ID}: ${DETAIL_URL}9901 answered HTTP 503`,
    );
    site.statuses.clear();
    site.rawDetails.set('9901', '<html>Page moved</html>');
    await expect(ingestWashingtonCountyBids(context(db, site.fetch, NOW, null))).rejects.toThrow('bid 9901 has no Bid details table');
  });

  it(`reads at most ${BIDS_PER_RUN} bids a run and resumes the pass`, async () => {
    const db = createTestDb();
    const site = fakeSite();
    for (let id = 1; id <= BIDS_PER_RUN + 5; id++) site.list.push(listed(String(id)));
    const first = await ingestWashingtonCountyBids(context(db, site.fetch, NOW, null));
    expect(first).toEqual({ done: false, cursor: JSON.stringify({ passStartedAt: NOW }), rowsChanged: BIDS_PER_RUN });
    expect(site.requests[1]).toBe(`${DETAIL_URL}9901`);
    expect(site.requests[2]).toBe(`${DETAIL_URL}${BIDS_PER_RUN + 5}`);
    const second = await ingestWashingtonCountyBids(context(db, site.fetch, '2026-12-06T16:00:00Z', first.cursor));
    expect(second).toEqual({ done: true, cursor: null, rowsChanged: 6 });
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM opportunities')).toEqual([{ n: BIDS_PER_RUN + 6 }]);
  });

  it('pauses when the tick budget runs out', async () => {
    const db = createTestDb();
    const site = fakeSite();
    expect(await ingestWashingtonCountyBids(context(db, site.fetch, NOW, null, 0))).toEqual({
      done: false,
      cursor: JSON.stringify({ passStartedAt: NOW }),
      rowsChanged: 0,
    });
    expect(site.requests).toEqual([]);
    for (let id = 1; id <= 12; id++) site.list.push(listed(String(id)));
    const result = await ingestWashingtonCountyBids(context(db, site.fetch, NOW, null, 3));
    expect(result).toMatchObject({ done: false, rowsChanged: 10 });
  });

  it('stops inside a batch when the deadline passes', async () => {
    const db = createTestDb();
    const site = fakeSite();
    for (let id = 1; id <= 5; id++) site.list.push(listed(String(id)));
    const tick = context(db, site.fetch, NOW, null);
    const expiring: SourceFetch = (url, init) => {
      if (url === `${DETAIL_URL}4`) tick.budget.deadline = 0;
      return site.fetch(url, init);
    };
    const result = await ingestWashingtonCountyBids({ ...tick, fetch: expiring });
    expect(result).toMatchObject({ done: false, rowsChanged: 3 });
    expect(site.requests.at(-1)).toBe(`${DETAIL_URL}4`);
  });

  it('waits the crawl delay between two requests', async () => {
    const db = createTestDb();
    const site = fakeSite();
    const times: number[] = [];
    const timed: SourceFetch = (url, init) => {
      times.push(Date.now());
      return site.fetch(url, init);
    };
    const paced = civicPlusBidsSource({ ...SITE, crawlDelayMs: 30, skip: () => false }, 24);
    await paced.run(context(db, timed, NOW, null));
    expect(times).toHaveLength(3);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(25);
    expect(times[2] - times[1]).toBeGreaterThanOrEqual(25);
  });
});

describe('CivicPlus Bids parsing', () => {
  const site = { id: 'example-bids', baseUrl: 'https://example.gov/', agencyName: 'City of Example', crawlDelayMs: 0, skip: () => false };
  const bid: ListedBid = { bidId: '7', category: 'General', title: 'Example', summary: null, status: 'Open', closes: '' };

  it('turns HTML into text', () => {
    expect(htmlToText('<p>A &amp; B&nbsp;&nbsp;C</p><p>D&#39;s &#x2019;E&#X41; &unknown;</p>')).toBe("A & B C\nD's ’EA &unknown;");
    expect(htmlToText('<span> </span>')).toBeNull();
  });

  it('reads the list and refuses an unknown row layout', () => {
    const html = listHtml([listed('1', { summary: 'First', category: 'A' }), listed('2', { category: 'B', closes: '' })]);
    expect(parseBidList(html)).toEqual([
      { bidId: '1', category: 'A', title: 'Bid 1', summary: 'First', status: 'Closed', closes: '1/5/2026 2:00 PM' },
      { bidId: '2', category: 'B', title: 'Bid 2', summary: null, status: 'Closed', closes: '' },
    ]);
    expect(parseBidList('<p>No bids</p>')).toEqual([]);
    expect(() => parseBidList('<div class="bidsHeader listHeader"><span>A</span><div class="listItemsRow bid">odd</div>')).toThrow(
      'unknown layout',
    );
  });

  it('maps types, statuses, contacts and documents', () => {
    const detail = parseBidDetail(
      detailHtml({
        'Bid Title': 'RFP for Example Services',
        Category: 'Requests',
        Status: 'Canceled',
        'Contact Person': 'Example Engineers<BR>555-555-0100',
        'Related Documents': [
          { title: 'Addendum', href: '"/DocumentCenter/View/1?a=1&amp;b=2"' },
          { title: '', href: 'https://files.example.gov/x.pdf' },
        ],
      }),
    );
    expect(toOpportunity(site, bid, detail)).toMatchObject({
      agency_id: 'city-example',
      solicitation_type: 'rfp',
      status: 'cancelled',
      contact: 'Example Engineers, 555-555-0100',
      documents: JSON.stringify([
        { title: 'Addendum', url: 'https://example.gov/DocumentCenter/View/1?a=1&b=2' },
        { title: 'https://files.example.gov/x.pdf', url: 'https://files.example.gov/x.pdf' },
      ]),
    });
    const typed = (title: string) => toOpportunity(site, { ...bid, title }, null).solicitation_type;
    expect([typed('Request for Qualifications'), typed('RFI: parks'), typed('Plow trucks')]).toEqual(['rfq', 'rfi', 'bid']);
    expect(toOpportunity(site, { ...bid, status: 'Pending' }, null)).toMatchObject({
      status: 'unknown',
      status_raw: 'Pending',
      due_text: null,
    });
  });

  it('rereads a bid whose closing text changed', () => {
    const stored = { id: '7', fetched_at: NOW, title: 'Example', status_raw: 'Closed', due_at: null, due_text: null, removed_at: null };
    const closed = { ...bid, status: 'Closed' };
    expect(needsDetail(closed, stored, NEXT_DAY)).toBe(false);
    expect(needsDetail({ ...closed, closes: 'Upon Contract' }, stored, NEXT_DAY)).toBe(true);
    expect(needsDetail({ ...closed, closes: 'Upon Contract' }, { ...stored, due_text: 'Upon Contract' }, NEXT_DAY)).toBe(false);
    expect(needsDetail({ ...closed, title: 'Renamed' }, stored, NEXT_DAY)).toBe(true);
  });
});
