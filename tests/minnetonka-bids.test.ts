import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { type BidItem, minnetonkaBids, PAGE_URL, parseBids, recordId, SOURCE_ID, toOpportunity } from '../src/ingest/minnetonka-bids.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

const FIXTURE: { page_html: string } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'minnetonka-bids.json'), 'utf8'),
);
const SAMPLES = join(import.meta.dirname, '..', 'samples', 'minnetonka-bids');
const NOW = '2099-03-01T15:00:00Z';
const NEXT_DAY = '2099-03-02T15:00:00Z';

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
  const result = await minnetonkaBids.run(context(db, site.fetch, NOW));
  return { db, site, result };
}

describe('minnetonka-bids', () => {
  it('stores each bid in the accordion, keyed by city project number', async () => {
    const { db, site, result } = await firstLoad();
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 2 });
    expect(site.requests).toEqual([PAGE_URL]);
    expect(await opportunity(db, '99901')).toMatchObject({
      source_id: SOURCE_ID,
      fetched_at: NOW,
      source_as_of: null,
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
      agency_id: 'city-minnetonka',
      title: '2099 Example Street Reconstruction',
      description: [
        'Bids will be received electronically at the QuestCDN bidding site and will then be opened publicly for the following approximate major quantities:',
        'Bid number: 2099-001-ENG',
        'Bid deadline: 1 p.m. local time on Thursday, March 12, 2099',
        'Location: Bids will be opened at Example City Hall, 100 Example Blvd., Example, MN',
        'Quantities: Example Wearing Course Mix, 1000 Ton; Example Concrete Curb and Gutter, 500 LIN FT',
      ].join('\n'),
      solicitation_type: 'bid',
      agency_number: '99901',
      questcdn_id: '99999991',
      status: 'open',
      due_at: '2099-03-12T18:00:00Z',
      due_text: null,
      city_name: 'Minnetonka',
      county_fips: '27053',
      contact: 'Example Engineer, PE - Project Engineer, 555-555-0100',
      detail_url: PAGE_URL,
      documents: null,
    });
    expect(await opportunity(db, '99902')).toMatchObject({
      title: 'Example Trail',
      description: [
        'Bids will be received electronically at the QuestCDN bidding site.',
        'Bid deadline: 10 a.m. local time, Tuesday, April 7',
        'Quantities: Example Bituminous Trail, 2,000 Square Yards',
      ].join('\n'),
      agency_number: '99902',
      questcdn_id: '99999992',
      status: 'open',
      due_at: null,
      due_text: null,
      contact: 'Example Consultant, Example & Partners, 555-555-0101',
    });
    expect(await db.prepare('SELECT COUNT(*) AS n FROM opportunities').first('n')).toBe(2);
  });

  it('registers a daily source', () => {
    expect(minnetonkaBids).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
  });

  it('changes nothing on a rerun of the same page', async () => {
    const { db, site } = await firstLoad();
    expect(await minnetonkaBids.run(context(db, site.fetch, NEXT_DAY))).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(await opportunity(db, '99901')).toMatchObject({ fetched_at: NEXT_DAY, changed_at: NOW });
  });

  it('closes a bid once its deadline passes and never closes one whose deadline has no year', async () => {
    const { db, site } = await firstLoad();
    expect((await minnetonkaBids.run(context(db, site.fetch, '2099-03-12T18:00:00Z'))).rowsChanged).toBe(0);
    expect((await minnetonkaBids.run(context(db, site.fetch, '2099-03-12T18:00:01Z'))).rowsChanged).toBe(1);
    expect(await opportunity(db, '99901')).toMatchObject({ status: 'closed' });
    await minnetonkaBids.run(context(db, site.fetch, '2099-12-31T15:00:00Z'));
    expect(await opportunity(db, '99902')).toMatchObject({ status: 'open' });
  });

  it('marks a bid that leaves the page removed and restores it when it comes back', async () => {
    const { db, site } = await firstLoad();
    const original = site.html;
    site.html = original.replace(/<div class='accordion-item' id='ExampleTrail'[\s\S]*?(?=\n<\/div><\/div>\n\s*<script)/, '');
    expect((await minnetonkaBids.run(context(db, site.fetch, NEXT_DAY))).rowsChanged).toBe(1);
    expect(await opportunity(db, '99902')).toMatchObject({ removed_at: NEXT_DAY });
    site.html = original;
    await minnetonkaBids.run(context(db, site.fetch, '2099-03-03T15:00:00Z'));
    expect(await opportunity(db, '99902')).toMatchObject({ removed_at: null, changed_at: NOW });
  });

  it('marks every bid removed when the page says there are none', async () => {
    const { db, site } = await firstLoad();
    site.html = readFileSync(join(SAMPLES, 'bid-postings.html'), 'utf8');
    expect(await minnetonkaBids.run(context(db, site.fetch, NEXT_DAY))).toEqual({ done: true, cursor: null, rowsChanged: 2 });
  });

  it('reads the two bids in the real 2026-03-14 copy and none on the real empty page', () => {
    expect(parseBids(readFileSync(join(SAMPLES, 'bid-postings.html'), 'utf8'))).toEqual([]);
    const bids = parseBids(readFileSync(join(SAMPLES, 'bid-postings-wayback-20260314.html'), 'utf8'));
    expect(bids?.map(recordId)).toEqual(['25609', '26305']);
    expect(bids?.[0]).toMatchObject({
      title: '2026 Mill and Overlay',
      bidNumber: '2026-002-ENG',
      deadline: '1 p.m. local time on Thursday, March 12, 2026',
      questcdnId: '10060831',
      contact: 'Kevin Rudd, PE - Project Engineer, 651-728-3406',
    });
    expect(bids?.[0].quantities).toHaveLength(7);
    expect(bids?.[0].quantities[0]).toEqual({ item: 'Type SP 9.5 Wearing Course Mix SPWEA340C', quantity: '7200', unit: 'Ton' });
    expect(bids?.[1]).toMatchObject({ bidNumber: null, questcdnId: '10067157', contact: 'Matt Blazer, Bolton & Menk, 612-756-4823' });
    expect(bids?.[1].overview).toMatch(/^Bids will be received electronically/);
  });

  it('keys an item with no project number by its accordion id and reads nothing past the widget', () => {
    const bids = parseBids(
      `<div class="accordion_widget"><div class="accordion-item" id="ExampleSalt"><div class="title">Example Salt</div><div class="inner-content"><h3>Bid Deadline</h3><p>Soon</p></div></div></div><script></script><footer><p>Contact Us</p><p>City project number 1</p></footer>`,
    );
    expect(bids).toEqual([
      {
        accordionId: 'ExampleSalt',
        title: 'Example Salt',
        project: null,
        bidNumber: null,
        deadline: 'Soon',
        location: null,
        overview: null,
        quantities: [],
        questcdnId: null,
        contact: null,
      },
    ]);
    expect(bids?.map(recordId)).toEqual(['item:ExampleSalt']);
    expect(parseBids('<p>No widget</p>')).toBeNull();
  });

  it('reads bare items, short table rows and a widget with no script after it', () => {
    const bids = parseBids(
      `<div class="accordion_widget"><div class="accordion-item"><div class="title">City project number 99903</div></div><div class="accordion-item" id="Bare"><div class="title">Example Bare Bid</div><div class="inner-content"><p>City project number 99904</p><table><tr><td>Note</td></tr><tr><td></td><td>1</td><td>Each</td></tr></table><h3>Overview</h3></div></div></div>`,
    );
    expect(bids).toEqual([expect.objectContaining({ accordionId: 'Bare', project: '99904', overview: null, quantities: [] })]);
    expect(toOpportunity(bids?.[0] as BidItem, NOW)).toMatchObject({ description: null, status: 'open', due_at: null, due_text: null });
  });

  it('reads a heading with nothing after it as empty and skips an item with no title', () => {
    const bids = parseBids(
      `<div class="accordion_widget"><div class="accordion-item" id="NoTitle"><div class="inner-content"><p>City project number 99906</p></div></div><div class="accordion-item" id="Tail"><div class="title">Example Tail Bid</div><div class="inner-content"><p>City project number 99907</p><h3>Bid Deadline</h3></div></div></div>`,
    );
    expect(bids).toEqual([expect.objectContaining({ accordionId: 'Tail', project: '99907', deadline: null })]);
  });

  it('closes a bid with a dated deadline and no time the day after', () => {
    const bid = parseBids(
      `<div class="accordion_widget"><div class="accordion-item" id="X"><div class="title">Example Bid</div><div class="inner-content"><p>City project number 99905</p><h3>Bid Deadline</h3><p>Thursday, March 12, 2099</p></div></div></div>`,
    )?.[0] as BidItem;
    expect(toOpportunity(bid, '2099-03-13T04:59:59Z')).toMatchObject({ status: 'open', due_at: null, due_text: '2099-03-12' });
    expect(toOpportunity(bid, '2099-03-13T05:00:00Z')).toMatchObject({ status: 'closed' });
  });

  it('refuses a page with no accordion widget and an HTTP error', async () => {
    const moved = fakeSite();
    moved.html = '<p>Moved.</p>';
    await expect(minnetonkaBids.run(context(createTestDb(), moved.fetch, NOW))).rejects.toThrow(
      'the page has no accordion widget; refusing to mark every row removed',
    );
    const blocked = fakeSite();
    blocked.status = 403;
    await expect(minnetonkaBids.run(context(createTestDb(), blocked.fetch, NOW))).rejects.toThrow(`${PAGE_URL} answered HTTP 403`);
  });

  it('waits for budget before reading anything', async () => {
    const site = fakeSite();
    expect(await minnetonkaBids.run(context(createTestDb(), site.fetch, NOW, 0))).toEqual({ done: false, cursor: null, rowsChanged: 0 });
    expect(site.requests).toEqual([]);
  });
});
