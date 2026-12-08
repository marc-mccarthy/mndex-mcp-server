import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { dueDate, PAGE_URL, parseAccordion, rochesterBids, SOURCE_ID, toOpportunity } from '../src/ingest/rochester-bids.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

interface FixtureItem {
  title: string;
  documents: { text: string; url: string }[];
  opened: string | null;
  due: string | null;
}

const FIXTURE: { active_requests: FixtureItem[] } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'rochester-bids.json'), 'utf8'),
);
const NOW = '2098-12-06T15:00:00Z';
const NEXT_DAY = '2098-12-07T15:00:00Z';
const RAMP = 'Request for Proposals: Example Parking Ramp Maintenance Services';

const escapeAmp = (text: string) => text.replace(/&/g, '&amp;');

// Same markup as the live GovStack accordion (samples/rochester-bids/requests-for-bids-proposals.html).
function renderItem(item: FixtureItem, index: number): string {
  const links = item.documents.map((doc) => `<p><a rel="noopener" href="${doc.url}" target="_blank">${escapeAmp(doc.text)}</a></p>`);
  const opened = item.opened === null ? [] : [`<p><strong>Opened: </strong>${item.opened}</p>`];
  const due = item.due === null ? [] : [`<p><strong>Proposals Due:</strong> ${item.due}</p>`];
  return `<p class="tab " >
    <a class="nav-link nav-button-link anchored-accordion-item collapsed" data-toggle="collapse" href="#collapse_${index}" name="x" role="button">
        ${item.title}
    </a>
  </p>
  <div id="collapse_${index}" class="info repeatable-content collapse  ">
    <div class="text">${[...links, ...opened, ...due].join('\n')}</div>
  </div>`;
}

const renderPage = (items: FixtureItem[]) =>
  `<html><body><p class="heading">Active Requests</p><div class="repeatable accordion anchored-accordion tab-basic ">${items.map(renderItem).join('\n')}</div></body></html>`;

function fakeSite() {
  const state = { items: structuredClone(FIXTURE.active_requests), status: 200, requests: [] as string[] };
  const fetch: SourceFetch = async (url) => {
    state.requests.push(url);
    if (state.status !== 200) return new Response('error', { status: state.status });
    return new Response(renderPage(state.items));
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
  const result = await rochesterBids.run(context(db, site.fetch, NOW));
  return { db, site, result };
}

describe('rochester-bids', () => {
  it('stores each active request and skips the bidVAULT pointer', async () => {
    const { db, site, result } = await firstLoad();
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 1 });
    expect(site.requests).toEqual([PAGE_URL]);
    const count = await db.prepare('SELECT COUNT(*) AS n FROM opportunities').first<{ n: number }>();
    expect(count?.n).toBe(1);
    expect(await opportunity(db, RAMP)).toMatchObject({
      source_id: SOURCE_ID,
      fetched_at: NOW,
      source_as_of: null,
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
      agency_id: 'city-rochester',
      title: 'Example Parking Ramp Maintenance Services',
      solicitation_type: 'rfp',
      status: 'open',
      status_raw: 'Active Requests',
      posted_at: '2099-01-04',
      due_at: '2099-01-25T20:00:00Z',
      due_text: null,
      city_name: 'Rochester',
      county_fips: '27109',
      detail_url: PAGE_URL,
      documents: JSON.stringify([
        {
          title: 'Example Parking Ramp Maintenance Services',
          url: 'https://media-002-us.cdn.govstack.com/rochestermn-us/media/abc12345/rfp_example_ramp.pdf',
        },
        {
          title: 'City of Rochester Professional Service Compliance Requirements',
          url: 'https://media-002-us.cdn.govstack.com/rochestermn-us/media/def67890/bid-specification-language-example.pdf',
        },
      ]),
    });
  });

  it('registers a daily source', () => {
    expect(rochesterBids).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
  });

  it('changes nothing on a rerun of the same page', async () => {
    const { db, site } = await firstLoad();
    expect(await rochesterBids.run(context(db, site.fetch, NEXT_DAY))).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(await opportunity(db, RAMP)).toMatchObject({ fetched_at: NEXT_DAY, changed_at: NOW });
  });

  it('closes a request whose deadline has passed while it stays listed', async () => {
    const { db, site } = await firstLoad();
    expect((await rochesterBids.run(context(db, site.fetch, '2099-01-25T20:00:01Z'))).rowsChanged).toBe(1);
    expect(await opportunity(db, RAMP)).toMatchObject({ status: 'closed', status_raw: 'Active Requests' });
  });

  it('marks a request that leaves the page removed and restores it when it comes back', async () => {
    const { db, site } = await firstLoad();
    const original = site.items;
    site.items = original.filter((item) => item.title !== RAMP);
    expect((await rochesterBids.run(context(db, site.fetch, NEXT_DAY))).rowsChanged).toBe(1);
    expect(await opportunity(db, RAMP)).toMatchObject({ removed_at: NEXT_DAY });
    site.items = original;
    await rochesterBids.run(context(db, site.fetch, '2098-12-08T15:00:00Z'));
    expect(await opportunity(db, RAMP)).toMatchObject({ removed_at: null, changed_at: NOW });
  });

  it('reads the real page markup', () => {
    const html = readFileSync(join(import.meta.dirname, '..', 'samples', 'rochester-bids', 'requests-for-bids-proposals.html'), 'utf8');
    const items = parseAccordion(html);
    expect(items.map((item) => item.title)).toEqual([
      'Request for Qualifications: Link Bus Rapid Transit Creative Campaign Strategy & Concept Development',
      'Electronic Bid Requests',
    ]);
    expect(parseAccordion(renderPage([{ title: '<span></span>', documents: [], opened: null, due: null }]))).toEqual([]);
    expect(toOpportunity(items[0], '2026-12-06T15:00:00Z')).toMatchObject({
      title: 'Link Bus Rapid Transit Creative Campaign Strategy & Concept Development',
      solicitation_type: 'rfq',
      status: 'closed',
      posted_at: '2026-10-02',
      due_at: '2026-10-22T04:59:00Z',
    });
  });

  it('reads due lines with or without a time', () => {
    expect(dueDate('2:00 p.m. Central Daylight Time, June 3, 2099')).toEqual({ due_at: '2099-06-03T19:00:00Z', due_text: null });
    expect(dueDate('2 p.m. Central Daylight Time, June 3, 2099')).toEqual({ due_at: '2099-06-03T19:00:00Z', due_text: null });
    expect(dueDate('Dec. 9, 2099')).toEqual({ due_at: null, due_text: '2099-12-09' });
    expect(dueDate('Smarch 3, 2099')).toEqual({ due_at: null, due_text: null });
    expect(dueDate('To be announced')).toEqual({ due_at: null, due_text: null });
    expect(dueDate(null)).toEqual({ due_at: null, due_text: null });
  });

  it('reads an item with no dates, a dated day with no time and a link with no text', () => {
    const bare = toOpportunity({ title: 'Snow Removal Bid', body: '<p>Details to follow.</p>' }, NOW);
    expect(bare).toMatchObject({ title: 'Snow Removal Bid', solicitation_type: 'bid', status: 'open', posted_at: null, documents: null });
    const body =
      '<p></p><p><a href="https://example.gov/x.pdf"><img src="x.png"></a></p><p><strong>Opened:</strong> soon</p><p><strong>Bids Due:</strong> December 5, 2098</p>';
    expect(toOpportunity({ title: 'Request for Information: Example', body }, NOW)).toMatchObject({
      title: 'Example',
      solicitation_type: 'rfi',
      status: 'closed',
      posted_at: null,
      due_text: '2098-12-05',
      documents: JSON.stringify([{ title: 'https://example.gov/x.pdf', url: 'https://example.gov/x.pdf' }]),
    });
    expect(toOpportunity({ title: 'Example', body: '<p><strong>Bids Due:</strong> December 6, 2098</p>' }, NOW).status).toBe('open');
  });

  it('refuses a page with no accordion and an HTTP error', async () => {
    const empty = fakeSite();
    empty.items = [];
    await expect(rochesterBids.run(context(createTestDb(), empty.fetch, NOW))).rejects.toThrow(
      'the page has no accordion items; refusing to mark every one removed',
    );
    const down = fakeSite();
    down.status = 503;
    await expect(rochesterBids.run(context(createTestDb(), down.fetch, NOW))).rejects.toThrow(`${PAGE_URL} answered HTTP 503`);
  });

  it('waits for budget before reading anything', async () => {
    const site = fakeSite();
    expect(await rochesterBids.run(context(createTestDb(), site.fetch, NOW, 0))).toEqual({ done: false, cursor: null, rowsChanged: 0 });
    expect(site.requests).toEqual([]);
  });
});
