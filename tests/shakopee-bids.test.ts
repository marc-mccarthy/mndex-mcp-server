import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { PAGE_URL, parseDetail, parseList, SOURCE_ID, shakopeeBids, solicitationType, toOpportunity } from '../src/ingest/shakopee-bids.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

const FIXTURE: { page_html: string; posts: Record<string, string> } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'shakopee-bids.json'), 'utf8'),
);
const SAMPLES = join(import.meta.dirname, '..', 'samples', 'shakopee-bids');
const detailUrl = (id: string) => `https://shakopeemn.gov/bid_detail_T5_R${id}.php`;
const NOW = '2099-01-04T15:00:00Z';
const NEXT_DAY = '2099-01-05T15:00:00Z';

function fakeSite() {
  const state = { html: FIXTURE.page_html, posts: { ...FIXTURE.posts }, status: 200, requests: [] as string[] };
  const fetch: SourceFetch = async (url) => {
    state.requests.push(url);
    if (url === PAGE_URL) return state.status === 200 ? new Response(state.html) : new Response('error', { status: state.status });
    const id = /_R(\d+)\.php$/.exec(url)?.[1] ?? '';
    const post = state.posts[id];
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
  const result = await shakopeeBids.run(context(db, site.fetch, NOW));
  return { db, site, result };
}

describe('shakopee-bids', () => {
  it('stores each listed posting with its detail page, keyed by record id', async () => {
    const { db, site, result } = await firstLoad();
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 3 });
    expect(site.requests).toEqual([PAGE_URL, detailUrl('903'), detailUrl('902'), detailUrl('901')]);
    expect(await opportunity(db, '901')).toEqual({
      id: expect.any(Number),
      source_id: SOURCE_ID,
      source_record_id: '901',
      fetched_at: NOW,
      source_as_of: null,
      content_hash: expect.any(String),
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
      agency_id: 'city-shakopee',
      department: null,
      title: 'Advertisement for Bid',
      description: [
        'Example Park Improvement Project No. PR-99-001',
        'The City of Shakopee is soliciting bids for the construction of Example Park. Plans will be available January 5, 2099 at www.questcdn.com (Quest project #99999999).',
        'Questions should be directed to Sam Example, Planner at 952-555-0100.',
      ].join('\n'),
      solicitation_type: 'bid',
      category: null,
      agency_number: 'PR-99-001',
      questcdn_id: '99999999',
      state_project_number: null,
      status: 'open',
      status_raw: null,
      posted_at: '2099-01-05',
      due_at: '2099-01-26T16:00:00Z',
      due_text: null,
      prebid_at: null,
      city_name: 'Shakopee',
      county_fips: '27139',
      estimate_cents: null,
      contact: null,
      detail_url: detailUrl('901'),
      documents: JSON.stringify([
        {
          title: 'bids',
          url: 'https://shakopeemn.gov/Documents/Business%20And%20Development/RFPs%20Bids/Advertisement%20For%20Bids-Example%20Park.pdf?t=209901011200000',
        },
      ]),
    });
    expect(await opportunity(db, '902')).toMatchObject({
      title: 'Request for Proposals-City of Shakopee Sample Planning Study',
      description: 'Addendum #1\nThe City of Shakopee requests proposals for a sample planning study. Send questions.',
      solicitation_type: 'rfp',
      agency_number: null,
      questcdn_id: null,
      posted_at: '2099-01-08',
      due_at: '2099-02-11T20:00:00Z',
      documents: null,
    });
    expect(await opportunity(db, '903')).toMatchObject({
      description: 'The City of Shakopee is looking for a firm to study its example facilities.',
      solicitation_type: null,
      posted_at: '2099-01-10',
      due_at: null,
      due_text: '2099-01-30',
      status: 'open',
    });
  });

  // The real T5_R25 detail page links one address twice, as this does; mid-sentence, the pair leaves one space.
  it('leaves one space where two dropped addresses sat mid-sentence', () => {
    const link = '<a href="mailto:jo@example.gov">jo@example.gov</a><a rel="noopener" href="mailto:al@example.gov"></a>';
    const body = `Email ${link} or call 952-555-0100. Ask jo@example.gov al@example.gov now.`;
    const [posting] = parseList(FIXTURE.page_html) ?? [];
    if (posting === undefined) throw new Error('fixture has no posting');
    expect(toOpportunity(posting, body, NOW).description).toBe('Email or call 952-555-0100. Ask now.');
  });

  it('registers a daily source', () => {
    expect(shakopeeBids).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
  });

  it('changes nothing on a rerun, and closes a posting once its closing time or day passes', async () => {
    const { db, site } = await firstLoad();
    expect(await shakopeeBids.run(context(db, site.fetch, NEXT_DAY))).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(await opportunity(db, '901')).toMatchObject({ fetched_at: NEXT_DAY, changed_at: NOW });
    expect((await shakopeeBids.run(context(db, site.fetch, '2099-01-26T16:00:01Z'))).rowsChanged).toBe(1);
    expect(await opportunity(db, '901')).toMatchObject({ status: 'closed' });
    expect((await shakopeeBids.run(context(db, site.fetch, '2099-01-31T05:59:00Z'))).rowsChanged).toBe(0);
    expect((await shakopeeBids.run(context(db, site.fetch, '2099-01-31T06:00:00Z'))).rowsChanged).toBe(1);
    expect(await opportunity(db, '903')).toMatchObject({ status: 'closed' });
  });

  it('marks a posting that leaves the list removed and restores it when it comes back', async () => {
    const { db, site } = await firstLoad();
    const original = site.html;
    site.html = original.replace(
      /<table border="0" width="100%">\n<tbody>\n<tr>\n {2}<td width="50%">\n {4}<a name="rfpbid_rz902">[\s\S]*?<\/table>/,
      '',
    );
    expect((await shakopeeBids.run(context(db, site.fetch, NEXT_DAY))).rowsChanged).toBe(1);
    expect(await opportunity(db, '902')).toMatchObject({ removed_at: NEXT_DAY });
    expect(site.requests.slice(-2)).toEqual([detailUrl('903'), detailUrl('901')]);
    site.html = original;
    await shakopeeBids.run(context(db, site.fetch, '2099-01-06T15:00:00Z'));
    expect(await opportunity(db, '902')).toMatchObject({ removed_at: null, changed_at: NOW });
  });

  it('marks every posting removed when the table is empty', async () => {
    const { db, site } = await firstLoad();
    site.html = emptyTable(site.html);
    expect(await shakopeeBids.run(context(db, site.fetch, NEXT_DAY))).toEqual({ done: true, cursor: null, rowsChanged: 3 });
    expect(site.requests.at(-1)).toBe(PAGE_URL);
  });

  it('fails before writing on a bad list page, a missing detail page or a page with no posting text', async () => {
    const { db, site } = await firstLoad();
    site.status = 503;
    await expect(shakopeeBids.run(context(db, site.fetch, NEXT_DAY))).rejects.toThrow(`shakopee-bids: ${PAGE_URL} answered HTTP 503`);
    site.status = 200;
    site.html = '<html><body>Page moved</body></html>';
    await expect(shakopeeBids.run(context(db, site.fetch, NEXT_DAY))).rejects.toThrow(
      'shakopee-bids: the page has no RFPs & Bids table; refusing to mark every row removed',
    );
    site.html = FIXTURE.page_html;
    const { 902: _, ...without902 } = FIXTURE.posts;
    site.posts = without902;
    await expect(shakopeeBids.run(context(db, site.fetch, NEXT_DAY))).rejects.toThrow(
      `shakopee-bids: ${detailUrl('902')} answered HTTP 404`,
    );
    site.posts['902'] = '<html><body>No post</body></html>';
    await expect(shakopeeBids.run(context(db, site.fetch, NEXT_DAY))).rejects.toThrow(
      `shakopee-bids: ${detailUrl('902')} has no posting text`,
    );
    expect(await opportunity(db, '902')).toMatchObject({ fetched_at: NOW, removed_at: null });
  });

  it('fails on a posting with no title link', () => {
    const html = FIXTURE.page_html.replace('<a href="https://shakopeemn.gov/bid_detail_T5_R902.php">Request', 'Request');
    expect(() => parseList(html)).toThrow('shakopee-bids: posting 902 has no title link');
  });

  it('keeps a posting with no date cells open, and titles a PDF link with no text by its URL', () => {
    const html =
      '<table class="rpfbids"><a name="rfpbid_rz7"></a><a href="/bid_detail_T5_R7.php">Example</a><br>Example summary</td></table>';
    const [posting] = parseList(html) ?? [];
    expect(posting).toEqual({
      recordId: '7',
      title: 'Example',
      detailUrl: detailUrl('7'),
      summary: 'Example summary',
      opening: null,
      closing: null,
    });
    expect(toOpportunity(posting, 'See <a href="/Documents/x.pdf"></a>.', NOW)).toMatchObject({
      status: 'open',
      posted_at: null,
      due_at: null,
      due_text: null,
      documents: JSON.stringify([{ title: 'https://shakopeemn.gov/Documents/x.pdf', url: 'https://shakopeemn.gov/Documents/x.pdf' }]),
    });
  });

  it('lists a PDF linked twice once, under its first link text', () => {
    const [posting] =
      parseList('<table class="rpfbids"><a name="rfpbid_rz8"></a><a href="/bid_detail_T5_R8.php">Example</a><br></td></table>') ?? [];
    const body =
      'Read the <a href="/Documents/ad.pdf">advertisement</a>, again: <a href="https://shakopeemn.gov/Documents/ad.pdf">here</a>.';
    expect(toOpportunity(posting, body, NOW).documents).toBe(
      JSON.stringify([{ title: 'advertisement', url: 'https://shakopeemn.gov/Documents/ad.pdf' }]),
    );
  });

  it('stops before fetching when the tick has no budget left', async () => {
    const db = createTestDb();
    const site = fakeSite();
    expect(await shakopeeBids.run(context(db, site.fetch, NOW, 0))).toEqual({ done: false, cursor: null, rowsChanged: 0 });
    expect(site.requests).toEqual([]);
  });

  it('reads the type from the title, then the text', () => {
    expect(solicitationType('RFQ - Example Design')).toBe('rfq');
    expect(solicitationType('Request for Qualifications')).toBe('rfq');
    expect(solicitationType('Example Study\nThe city requests proposals.')).toBe('rfp');
    expect(solicitationType('Example Road\nSealed bids will be received.')).toBe('bid');
    expect(solicitationType('Example Study')).toBeNull();
  });

  it('reads the real list and detail pages', () => {
    const postings = parseList(readFileSync(join(SAMPLES, 'rfps_bids.html'), 'utf8'));
    expect(postings).toHaveLength(19);
    expect(postings?.[0]).toMatchObject({ recordId: '39', title: 'City of Shakopee Facilities Study', summary: null });
    const valleyCrest = postings?.find((posting) => posting.recordId === '25');
    expect(valleyCrest).toEqual({
      recordId: '25',
      title: 'Advertisement for Bid',
      detailUrl: detailUrl('25'),
      summary: 'Valley Crest Park Improvement Project No. PR-20-003',
      opening: 'January 22, 2026\n8:00\nAM',
      closing: 'February 05, 2026\n10:00\nAM',
    });
    const body = parseDetail(readFileSync(join(SAMPLES, 'bid_detail_T5_R25.html'), 'utf8'));
    if (valleyCrest === undefined || body === null) throw new Error('sample did not parse');
    const row = toOpportunity(valleyCrest, body, '2026-12-06T19:00:00Z');
    expect(row).toMatchObject({
      solicitation_type: 'bid',
      agency_number: 'PR-20-003',
      questcdn_id: '10010821',
      status: 'closed',
      posted_at: '2026-01-22',
      due_at: '2026-02-05T16:00:00Z',
    });
    expect(row.description).not.toContain('@');
    expect(row.description).not.toMatch(/\b(or|at)\s*\./);
    expect(JSON.parse(row.documents ?? '[]')).toHaveLength(1);
    expect(toOpportunity(postings?.[0] ?? valleyCrest, '', '2026-12-06T19:00:00Z')).toMatchObject({
      posted_at: '2026-11-18',
      due_at: '2026-12-18T22:30:00Z',
      status: 'open',
    });
  });
});

function emptyTable(html: string): string {
  return html.replace(/<tr><td colspan="3">[\s\S]*<\/td><\/tr>\n<\/tbody>/, '<tr><td colspan="3">\n</td></tr>\n</tbody>');
}
