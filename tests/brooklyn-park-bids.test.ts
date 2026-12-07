import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  brooklynParkBids,
  modifiedToIso,
  PAGE_JSON_URL,
  PAGE_URL,
  parseTable,
  recordId,
  SOURCE_ID,
  toOpportunity,
} from '../src/ingest/brooklyn-park-bids.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

type Page = { modified?: string; link?: string; content?: { rendered?: string } };
const FIXTURE: Page[] = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'brooklyn-park-bids.json'), 'utf8'));
const NOW = '2098-12-20T15:00:00Z';
const NEXT_DAY = '2098-12-21T15:00:00Z';
const UPLOADS = 'https://www.brooklynpark.org/wp-content/uploads/2098/12';
const TREE = `Example Tree Removal|${UPLOADS}/Example-Tree-Removal-BidPacket.pdf`;
const SOFTWARE = `Example Software System|${UPLOADS}/Example_Software_RFP.pdf`;

function fakeSite() {
  const state = { pages: structuredClone(FIXTURE), status: 200, requests: [] as string[] };
  const fetch: SourceFetch = async (url) => {
    state.requests.push(url);
    if (state.status !== 200) return new Response('error', { status: state.status });
    return Response.json(state.pages);
  };
  return Object.assign(state, { fetch });
}

const content = (site: ReturnType<typeof fakeSite>) => site.pages[0].content as { rendered: string };

function context(db: D1Database, fetch: SourceFetch, now: string, queries = 900): IngestContext {
  return { db, fetch, now, cursor: null, firstLoad: true, budget: { deadline: Date.now() + 60_000, queriesLeft: queries } };
}

async function opportunity(db: D1Database, id: string) {
  return db.prepare('SELECT * FROM opportunities WHERE source_record_id = ?').bind(id).first<Record<string, unknown>>();
}

async function firstLoad() {
  const db = createTestDb();
  const site = fakeSite();
  const result = await brooklynParkBids.run(context(db, site.fetch, NOW));
  return { db, site, result };
}

describe('brooklyn-park-bids', () => {
  it('stores each table row from the page JSON', async () => {
    const { db, site, result } = await firstLoad();
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 2 });
    expect(site.requests).toEqual([PAGE_JSON_URL]);
    expect(await opportunity(db, TREE)).toMatchObject({
      source_id: SOURCE_ID,
      fetched_at: NOW,
      source_as_of: '2099-01-10T20:56:00Z',
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
      agency_id: 'city-brooklyn-park',
      title: 'Example Tree Removal',
      solicitation_type: 'other',
      status: 'open',
      due_at: null,
      due_text: '2099-01-04',
      city_name: 'Brooklyn Park',
      county_fips: '27053',
      detail_url: PAGE_URL,
      documents: JSON.stringify([
        { title: 'Learn more', url: `${UPLOADS}/Example-Tree-Removal-BidPacket.pdf` },
        { title: 'View addendum', url: `${UPLOADS}/Addendum-1-Example-Tree-Removal.pdf` },
      ]),
    });
    expect(await opportunity(db, SOFTWARE)).toMatchObject({
      due_text: '2099-01-17',
      documents: JSON.stringify([{ title: 'Learn more', url: `${UPLOADS}/Example_Software_RFP.pdf` }]),
    });
  });

  it('registers a daily source', () => {
    expect(brooklynParkBids).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
  });

  it('changes nothing on a rerun of the same page', async () => {
    const { db, site } = await firstLoad();
    expect(await brooklynParkBids.run(context(db, site.fetch, NEXT_DAY))).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(await opportunity(db, TREE)).toMatchObject({ fetched_at: NEXT_DAY, changed_at: NOW });
  });

  it('closes a row the day after its closing date while it stays listed', async () => {
    const { db, site } = await firstLoad();
    expect((await brooklynParkBids.run(context(db, site.fetch, '2099-01-05T05:59:59Z'))).rowsChanged).toBe(0);
    expect((await brooklynParkBids.run(context(db, site.fetch, '2099-01-05T06:00:00Z'))).rowsChanged).toBe(1);
    expect(await opportunity(db, TREE)).toMatchObject({ status: 'closed' });
  });

  it('marks a row that leaves the table removed and restores it when it comes back', async () => {
    const { db, site } = await firstLoad();
    const original = content(site).rendered;
    content(site).rendered = original.replace(/<tr><td>Example Tree Removal[\s\S]*?<\/tr>/, '');
    expect((await brooklynParkBids.run(context(db, site.fetch, NEXT_DAY))).rowsChanged).toBe(1);
    expect(await opportunity(db, TREE)).toMatchObject({ removed_at: NEXT_DAY });
    content(site).rendered = original;
    await brooklynParkBids.run(context(db, site.fetch, '2098-12-22T15:00:00Z'));
    expect(await opportunity(db, TREE)).toMatchObject({ removed_at: null, changed_at: NOW });
  });

  it('marks every row removed when the table keeps only its header', async () => {
    const { db, site } = await firstLoad();
    content(site).rendered = content(site).rendered.replace(/<\/tr><tr>[\s\S]*<\/tbody>/, '</tr></tbody>');
    expect(await brooklynParkBids.run(context(db, site.fetch, NEXT_DAY))).toEqual({ done: true, cursor: null, rowsChanged: 2 });
  });

  it('reads the real page table', () => {
    const sample: Page[] = JSON.parse(
      readFileSync(join(import.meta.dirname, '..', 'samples', 'brooklyn-park-bids', 'wp-json-pages-bids-rfps.json'), 'utf8'),
    );
    const rows = parseTable(sample[0].content?.rendered ?? '');
    expect(rows.map((row) => [row.name, row.closing])).toEqual([
      ['2026-2027 Tree Removal', '2026-11-04'],
      ['Community Development Software System', '2026-11-17'],
      ['Domestic Advocacy Services', '2026-11-20'],
    ]);
    expect(rows[1].documents[1]).toEqual({
      title: 'View addendum #1',
      url: 'https://www.brooklynpark.org/wp-content/uploads/2026/11/software-rfp-addendum.1.pdf',
    });
    expect(modifiedToIso(sample[0].modified)).toBe('2026-11-10T20:56:00Z');
  });

  it('reads rows with missing cells, odd dates and links with no text', () => {
    const html =
      '<table><tr><th>Heading</th></tr><tr><td></td><td>1/1/2099</td></tr><tr><td>Only A Name Bid</td></tr><tr class="r"><td style="w">X</td><td>soon</td><td><a href="https://x/y.pdf"><img src="i.png"></a></td></tr></table>';
    const rows = parseTable(html);
    expect(rows).toEqual([
      { name: 'Only A Name Bid', closing: null, documents: [] },
      { name: 'X', closing: null, documents: [{ title: 'https://x/y.pdf', url: 'https://x/y.pdf' }] },
    ]);
    expect(recordId(rows[0])).toBe('Only A Name Bid|');
    expect(toOpportunity(rows[0], PAGE_URL, NOW)).toMatchObject({
      solicitation_type: 'bid',
      status: 'open',
      due_text: null,
      documents: null,
    });
  });

  it('reads WordPress local times around midnight and noon', () => {
    expect(modifiedToIso('2099-01-10T00:05:00')).toBe('2099-01-10T06:05:00Z');
    expect(modifiedToIso('2099-07-10T12:30:00')).toBe('2099-07-10T17:30:00Z');
    expect(modifiedToIso('2099-07-10T09:30:00')).toBe('2099-07-10T14:30:00Z');
    expect(modifiedToIso(undefined)).toBeNull();
  });

  it('falls back to the known page link and no as-of date', async () => {
    const site = fakeSite();
    site.pages = [{ content: site.pages[0].content }];
    const db = createTestDb();
    await brooklynParkBids.run(context(db, site.fetch, NOW));
    expect(await opportunity(db, TREE)).toMatchObject({ detail_url: PAGE_URL, source_as_of: null });
  });

  it('refuses no page, a page with no table and an HTTP error', async () => {
    const none = fakeSite();
    none.pages = [];
    await expect(brooklynParkBids.run(context(createTestDb(), none.fetch, NOW))).rejects.toThrow('returned no page content');
    const noTable = fakeSite();
    content(noTable).rendered = '<p>Moved.</p>';
    await expect(brooklynParkBids.run(context(createTestDb(), noTable.fetch, NOW))).rejects.toThrow(
      'the page has no table; refusing to mark every row removed',
    );
    const down = fakeSite();
    down.status = 503;
    await expect(brooklynParkBids.run(context(createTestDb(), down.fetch, NOW))).rejects.toThrow(`${PAGE_JSON_URL} answered HTTP 503`);
  });

  it('waits for budget before reading anything', async () => {
    const site = fakeSite();
    expect(await brooklynParkBids.run(context(createTestDb(), site.fetch, NOW, 0))).toEqual({ done: false, cursor: null, rowsChanged: 0 });
    expect(site.requests).toEqual([]);
  });
});
