import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { coonRapidsBids, dueDay, PAGE_URL, parseWidget, recordId, SOURCE_ID, toOpportunity } from '../src/ingest/coon-rapids-bids.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

const FIXTURE: { page_html: string } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'coon-rapids-bids.json'), 'utf8'),
);
const NOW = '2099-07-20T15:00:00Z';
const NEXT_DAY = '2099-07-21T15:00:00Z';
const PROGRAM = 'news:99001';
const MOWING = 'document:99002';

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

async function opportunity(db: D1Database, id: string) {
  return db.prepare('SELECT * FROM opportunities WHERE source_record_id = ?').bind(id).first<Record<string, unknown>>();
}

async function firstLoad() {
  const db = createTestDb();
  const site = fakeSite();
  const result = await coonRapidsBids.run(context(db, site.fetch, NOW));
  return { db, site, result };
}

describe('coon-rapids-bids', () => {
  it('stores each News Flash item on the page', async () => {
    const { db, site, result } = await firstLoad();
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 2 });
    expect(site.requests).toEqual([PAGE_URL]);
    expect(await opportunity(db, PROGRAM)).toMatchObject({
      source_id: SOURCE_ID,
      fetched_at: NOW,
      source_as_of: null,
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
      agency_id: 'city-coon-rapids',
      title: 'Example Program Solicitation for Proposals 2099',
      description: 'The city will accept proposals for example program administration services. Deadline August 14, 2099.',
      solicitation_type: 'rfp',
      status: 'open',
      due_at: null,
      due_text: '2099-08-14',
      city_name: 'Coon Rapids',
      county_fips: '27003',
      detail_url: 'https://www.coonrapidsmn.gov/CivicAlerts.aspx?AID=99001',
      documents: null,
    });
    expect(await opportunity(db, MOWING)).toMatchObject({
      title: 'Example Mowing Services Request for Quotations',
      description: 'Quotes for example park mowing & trimming.',
      solicitation_type: 'rfq',
      due_text: null,
      detail_url: 'https://www.coonrapidsmn.gov/DocumentCenter/View/99002',
    });
    expect(await db.prepare('SELECT COUNT(*) AS n FROM opportunities').first('n')).toBe(2);
  });

  it('registers a daily source', () => {
    expect(coonRapidsBids).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
  });

  it('changes nothing on a rerun of the same page', async () => {
    const { db, site } = await firstLoad();
    expect(await coonRapidsBids.run(context(db, site.fetch, NEXT_DAY))).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(await opportunity(db, PROGRAM)).toMatchObject({ fetched_at: NEXT_DAY, changed_at: NOW });
  });

  it('closes an item the day after its deadline while it stays listed', async () => {
    const { db, site } = await firstLoad();
    expect((await coonRapidsBids.run(context(db, site.fetch, '2099-08-15T04:59:59Z'))).rowsChanged).toBe(0);
    expect((await coonRapidsBids.run(context(db, site.fetch, '2099-08-15T05:00:00Z'))).rowsChanged).toBe(1);
    expect(await opportunity(db, PROGRAM)).toMatchObject({ status: 'closed' });
    expect(await opportunity(db, MOWING)).toMatchObject({ status: 'open' });
  });

  it('marks an item that leaves the widget removed and restores it when it comes back', async () => {
    const { db, site } = await firstLoad();
    const original = site.html;
    site.html = original.replace(/<li class="widgetItem" data-index="1">[\s\S]*?<\/li>/, '');
    expect((await coonRapidsBids.run(context(db, site.fetch, NEXT_DAY))).rowsChanged).toBe(1);
    expect(await opportunity(db, MOWING)).toMatchObject({ removed_at: NEXT_DAY });
    site.html = original;
    await coonRapidsBids.run(context(db, site.fetch, '2099-07-22T15:00:00Z'));
    expect(await opportunity(db, MOWING)).toMatchObject({ removed_at: null, changed_at: NOW });
  });

  it('marks every item removed when the widget is empty', async () => {
    const { db, site } = await firstLoad();
    site.html = site.html.replace(/<ol class="semanticList">[\s\S]*<\/ol>/, '');
    expect(await coonRapidsBids.run(context(db, site.fetch, NEXT_DAY))).toEqual({ done: true, cursor: null, rowsChanged: 2 });
  });

  it('reads the real empty RFP page and the real News Flash markup', () => {
    const samples = join(import.meta.dirname, '..', 'samples', 'coon-rapids-bids');
    expect(parseWidget(readFileSync(join(samples, 'request-for-proposals.html'), 'utf8'))).toEqual([]);
    const items = parseWidget(readFileSync(join(samples, 'home-news-flash.html'), 'utf8'));
    expect(items[0]).toEqual({
      title: 'Season of Giving Donations',
      summary: 'Drop off donations for local charities at City Hall and several other City buildings!',
      url: 'https://www.coonrapidsmn.gov/CivicAlerts.aspx?AID=4749',
    });
    expect(items.every((item) => item.url.includes('/CivicAlerts.aspx?AID='))).toBe(true);
  });

  it('skips items with no titled link and keys other links by URL', () => {
    const html = `<div ${'data-widget-controller-path="/NewsFlash/Widget"'}><li class="widgetItem"><h2 class="widgetTitle">No link</h2></li><li class="widgetItem"><h2 class="widgetTitle"><a href="/x"><img src="i.png"></a></h2></li><li class="widgetItem"><h2 class="widgetTitle"><a href="https://example.com/rfp.pdf">Bid for Example Salt</a></h2></li></div>`;
    const items = parseWidget(html);
    expect(items).toEqual([{ title: 'Bid for Example Salt', summary: null, url: 'https://example.com/rfp.pdf' }]);
    expect(recordId(items[0])).toBe('https://example.com/rfp.pdf');
    expect(toOpportunity(items[0], NOW)).toMatchObject({ solicitation_type: 'bid', status: 'open', description: null, due_text: null });
    expect(parseWidget('<p>No widget</p>')).toEqual([]);
  });

  it('reads only deadlines that carry a year', () => {
    expect(dueDay('Proposals are due by Sept. 3, 2099 at 2 p.m.')).toBe('2099-09-03');
    expect(dueDay('Deadline August 14.')).toBeNull();
    expect(dueDay('Posted July 15, 2099.')).toBeNull();
    expect(dueDay(null)).toBeNull();
  });

  it('refuses a page with no News Flash widget and an HTTP error', async () => {
    const moved = fakeSite();
    moved.html = '<p>Moved.</p>';
    await expect(coonRapidsBids.run(context(createTestDb(), moved.fetch, NOW))).rejects.toThrow(
      'the page has no News Flash widget; refusing to mark every row removed',
    );
    const down = fakeSite();
    down.status = 503;
    await expect(coonRapidsBids.run(context(createTestDb(), down.fetch, NOW))).rejects.toThrow(`${PAGE_URL} answered HTTP 503`);
  });

  it('waits for budget before reading anything', async () => {
    const site = fakeSite();
    expect(await coonRapidsBids.run(context(createTestDb(), site.fetch, NOW, 0))).toEqual({ done: false, cursor: null, rowsChanged: 0 });
    expect(site.requests).toEqual([]);
  });
});
