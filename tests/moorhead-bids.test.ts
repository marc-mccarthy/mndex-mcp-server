import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { moorheadBids, PAGE_URL, parseFeed, parsePost, SOURCE_ID, solicitationType, toOpportunity } from '../src/ingest/moorhead-bids.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

const FIXTURE: { page_html: string; posts: Record<string, string> } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'moorhead-bids.json'), 'utf8'),
);
const SAMPLES = join(import.meta.dirname, '..', 'samples', 'moorhead-bids');
const SITE = 'https://www.moorheadmn.gov';
const RFP = '/news/posts/rfp-example-services/';
const RFQ = '/news/posts/rfq-example-airport-design/';
const NOW = '2099-07-02T15:00:00Z';
const NEXT_DAY = '2099-07-03T15:00:00Z';

function fakeSite() {
  const state = { html: FIXTURE.page_html, posts: { ...FIXTURE.posts }, status: 200, requests: [] as string[] };
  const fetch: SourceFetch = async (url) => {
    state.requests.push(url);
    if (url === PAGE_URL) return state.status === 200 ? new Response(state.html) : new Response('error', { status: state.status });
    const post = state.posts[new URL(url).pathname];
    return post === undefined ? new Response('missing', { status: 404 }) : new Response(post);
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
  const result = await moorheadBids.run(context(db, site.fetch, NOW));
  return { db, site, result };
}

describe('moorhead-bids', () => {
  it('stores each post in the Open RFPs feed, keyed by its path', async () => {
    const { db, site, result } = await firstLoad();
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 2 });
    expect(site.requests).toEqual([PAGE_URL, `${SITE}${RFP}`, `${SITE}${RFQ}`]);
    expect(await opportunity(db, RFP)).toMatchObject({
      source_id: SOURCE_ID,
      fetched_at: NOW,
      source_as_of: null,
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
      agency_id: 'city-moorhead',
      department: 'Public Works',
      title: 'RFP Example Services',
      solicitation_type: 'rfp',
      status: 'open',
      posted_at: '2099-07-01',
      due_at: '2099-08-01T19:00:00Z',
      due_text: null,
      city_name: 'Moorhead',
      county_fips: '27027',
      detail_url: `${SITE}${RFP}`,
      documents: JSON.stringify([
        { title: 'Request for Proposal', url: `${SITE}/media/aaaa0001/2099-rfp-example-services.pdf` },
        { title: 'Attachment 1', url: `${SITE}/media/aaaa0002/2099-rfp-example-services-attachments.pdf` },
      ]),
    });
    expect((await opportunity(db, RFP))?.description).toContain('RFP closes at 2:00 pm on August 1, 2099');
    expect(await opportunity(db, RFQ)).toMatchObject({
      department: null,
      solicitation_type: 'rfq',
      status: 'open',
      posted_at: '2099-06-15',
      due_at: null,
      due_text: '2099-07-20',
      documents: null,
    });
  });

  it('registers a daily source', () => {
    expect(moorheadBids).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
  });

  it('changes nothing on a rerun, and closes a post once its closing date passes', async () => {
    const { db, site } = await firstLoad();
    expect(await moorheadBids.run(context(db, site.fetch, NEXT_DAY))).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(await opportunity(db, RFP)).toMatchObject({ fetched_at: NEXT_DAY, changed_at: NOW });
    expect((await moorheadBids.run(context(db, site.fetch, '2099-07-21T15:00:00Z'))).rowsChanged).toBe(1);
    expect(await opportunity(db, RFQ)).toMatchObject({ status: 'closed' });
    expect((await moorheadBids.run(context(db, site.fetch, '2099-08-01T19:00:01Z'))).rowsChanged).toBe(1);
    expect(await opportunity(db, RFP)).toMatchObject({ status: 'closed' });
  });

  it('marks a post that leaves the feed removed and restores it when it comes back', async () => {
    const { db, site } = await firstLoad();
    const original = site.html;
    site.html = original.replace(/<li class="gs-feed-list-item item">(?:(?!<\/li>)[\s\S])*rfq-example[\s\S]*?<\/li>/, '');
    expect((await moorheadBids.run(context(db, site.fetch, NEXT_DAY))).rowsChanged).toBe(1);
    expect(await opportunity(db, RFQ)).toMatchObject({ removed_at: NEXT_DAY });
    site.html = original;
    await moorheadBids.run(context(db, site.fetch, '2099-07-04T15:00:00Z'));
    expect(await opportunity(db, RFQ)).toMatchObject({ removed_at: null, changed_at: NOW });
  });

  it('marks every post removed when the feed shows no open RFPs', async () => {
    const { db, site } = await firstLoad();
    site.html = readFileSync(join(SAMPLES, 'bids-and-procurement.html'), 'utf8');
    expect(await moorheadBids.run(context(db, site.fetch, NEXT_DAY))).toEqual({ done: true, cursor: null, rowsChanged: 2 });
    expect(site.requests.at(-1)).toBe(PAGE_URL);
  });

  it('reads the feed of the real pages: empty on the bids page, every post on the news page', () => {
    expect(parseFeed(readFileSync(join(SAMPLES, 'bids-and-procurement.html'), 'utf8'))).toEqual([]);
    const news = parseFeed(readFileSync(join(SAMPLES, 'news.html'), 'utf8'));
    expect(news).toHaveLength(10);
    expect(news?.slice(0, 2)).toEqual(['/news/posts/charter-commission-meeting-december-8-2026/', '/news/posts/ordinance-2026-07/']);
    expect(parseFeed('<p>Page not found</p>')).toBeNull();
    expect(parseFeed('<ul class="gs-feed-list-news"><li><a class="gs-feed-list-title">No link</a></li></ul>')).toEqual([]);
  });

  it('reads the saved snow removal RFP post', () => {
    const html = readFileSync(join(SAMPLES, 'rfp-snow-removal-wayback-20260809.html'), 'utf8').replace(
      /\/web\/\d+(?:im_)?\/https:\/\/www\.moorheadmn\.gov/g,
      '',
    );
    const post = parsePost(html);
    expect(post).toMatchObject({ title: 'RFP Snow Removal Services', posted: 'July 29, 2026', category: 'Public Works' });
    if (post === null) throw new Error('no post');
    expect(toOpportunity('/news/posts/rfp-snow-removal-services/', post, '2026-08-09T17:05:01Z')).toMatchObject({
      department: 'Public Works',
      solicitation_type: 'rfp',
      status: 'open',
      posted_at: '2026-07-29',
      due_at: '2026-08-14T19:00:00Z',
      documents: JSON.stringify([
        { title: 'Request for Proposal', url: `${SITE}/media/vuvb5xu4/2026-rfp-snow-removal-services.pdf` },
        { title: 'Attachment 1', url: `${SITE}/media/j1sn0vly/2026-rfp-snow-removal-services-attachments.pdf` },
      ]),
    });
  });

  it('reads a bare post and refuses one without a title', () => {
    expect(parsePost('<h1>RFQ Bare</h1>')).toEqual({ title: 'RFQ Bare', posted: null, category: null, body: '' });
    expect(parsePost('<h1> </h1>')).toBeNull();
    expect(parsePost('<p>No heading</p>')).toBeNull();
    const bare = { title: 'Bare', posted: null, category: null, body: '' };
    expect(toOpportunity('/news/posts/bare/', bare, NOW)).toMatchObject({
      description: null,
      posted_at: null,
      due_at: null,
      due_text: null,
      status: 'open',
    });
    const other = parsePost('<h1>X</h1><ul class="gs-news-details-categories"><li><a title="General">General</a></li></ul>');
    expect(other?.category).toBeNull();
    const twice = '<div class="text base-text"><p><a href="/a.pdf">A</a> and <a href="/a.pdf">A again</a></p></div>';
    expect(toOpportunity('/news/posts/x/', { ...bare, body: twice }, NOW).documents).toBe(
      JSON.stringify([{ title: 'A', url: `${SITE}/a.pdf` }]),
    );
  });

  it('types RFQs and requests for quotes as rfq, the rest as rfp', () => {
    expect(solicitationType('RFQ Airport Design')).toBe('rfq');
    expect(solicitationType('Request for Quotes: asphalt')).toBe('rfq');
    expect(solicitationType('RFP Snow Removal Services')).toBe('rfp');
  });

  it('refuses a page with no feed, an HTTP error, a missing post and a post with no title', async () => {
    const moved = fakeSite();
    moved.html = '<p>Moved.</p>';
    await expect(moorheadBids.run(context(createTestDb(), moved.fetch, NOW))).rejects.toThrow(
      'the page has no Open RFPs feed; refusing to mark every row removed',
    );
    const down = fakeSite();
    down.status = 503;
    await expect(moorheadBids.run(context(createTestDb(), down.fetch, NOW))).rejects.toThrow(`${PAGE_URL} answered HTTP 503`);
    const gone = fakeSite();
    delete gone.posts[RFQ];
    const db = createTestDb();
    await expect(moorheadBids.run(context(db, gone.fetch, NOW))).rejects.toThrow(`${SITE}${RFQ} answered HTTP 404`);
    expect(await db.prepare('SELECT COUNT(*) AS n FROM opportunities').first('n')).toBe(0);
    const blank = fakeSite();
    blank.posts[RFQ] = '<p>Error</p>';
    await expect(moorheadBids.run(context(createTestDb(), blank.fetch, NOW))).rejects.toThrow(`${SITE}${RFQ} has no title`);
  });

  it('waits for budget before reading anything', async () => {
    const site = fakeSite();
    expect(await moorheadBids.run(context(createTestDb(), site.fetch, NOW, 0))).toEqual({ done: false, cursor: null, rowsChanged: 0 });
    expect(site.requests).toEqual([]);
  });
});
