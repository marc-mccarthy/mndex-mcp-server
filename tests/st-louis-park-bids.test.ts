import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import type { IngestContext } from '../src/ingest/source.js';
import {
  PAGE_URL,
  parseNotices,
  postedOn,
  recordId,
  SOURCE_ID,
  solicitationType,
  stLouisParkBids,
  toOpportunity,
} from '../src/ingest/st-louis-park-bids.js';
import { createTestDb } from './d1.js';

const FIXTURE: { page_html: string } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'st-louis-park-bids.json'), 'utf8'),
);
const NOW = '2099-12-04T15:00:00Z';
const NEXT_DAY = '2099-12-05T15:00:00Z';
const PDFS = 'https://www.stlouisparkmn.gov/files/assets/main';
const BID_KEY = '/files/assets/main/administration/documents/legal-notices/991126-advertisement-for-bids-example.pdf';
const RFP_KEY = '/files/assets/main/administration/documents/legal-notices/991022_rfp-example-services.pdf';
const RFQ_KEY = '/files/assets/main/administration/documents/legal-notices/990903_rfq-example-engineering.pdf';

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
  const result = await stLouisParkBids.run(context(db, site.fetch, NOW));
  return { db, site, result };
}

describe('st-louis-park-bids', () => {
  it('stores the bid, RFP and RFQ notices keyed by PDF path and skips the other legal notices', async () => {
    const { db, site, result } = await firstLoad();
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 3 });
    expect(site.requests).toEqual([PAGE_URL]);
    expect(await opportunity(db, BID_KEY)).toMatchObject({
      source_id: SOURCE_ID,
      fetched_at: NOW,
      source_as_of: null,
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
      agency_id: 'city-st-louis-park',
      title: '2100 Example Building Roof & Window Replacement',
      description: 'Advertisement for bids for Example Building Roof Replacement project.',
      solicitation_type: 'bid',
      agency_number: null,
      status: 'unknown',
      status_raw: 'Advertisement for bids',
      posted_at: '2099-11-26',
      due_at: null,
      due_text: null,
      city_name: 'St. Louis Park',
      county_fips: '27053',
      detail_url: PAGE_URL,
      documents: JSON.stringify([
        {
          title: 'Advertisement for bids for Example Building Roof Replacement project.',
          url: `${PDFS}/v/2/administration/documents/legal-notices/991126-advertisement-for-bids-example.pdf`,
        },
      ]),
    });
    expect(await opportunity(db, RFP_KEY)).toMatchObject({
      title: 'Request for proposals for 2100 Example Services',
      solicitation_type: 'rfp',
      posted_at: '2099-10-22',
    });
    expect(await opportunity(db, RFQ_KEY)).toMatchObject({
      title: 'Example engineering qualifications request',
      solicitation_type: 'rfq',
      posted_at: '2099-09-03',
    });
    expect(await db.prepare('SELECT COUNT(*) AS n FROM opportunities').first('n')).toBe(3);
  });

  it('registers a daily source', () => {
    expect(stLouisParkBids).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
  });

  it('changes nothing on a rerun, and keeps the row when the city uploads a new version of the PDF', async () => {
    const { db, site } = await firstLoad();
    expect(await stLouisParkBids.run(context(db, site.fetch, NEXT_DAY))).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(await opportunity(db, BID_KEY)).toMatchObject({ fetched_at: NEXT_DAY, changed_at: NOW });
    site.html = site.html.replace('/v/2/administration', '/v/3/administration');
    expect(await stLouisParkBids.run(context(db, site.fetch, '2099-12-06T15:00:00Z'))).toEqual({
      done: true,
      cursor: null,
      rowsChanged: 1,
    });
    expect(await opportunity(db, BID_KEY)).toMatchObject({ changed_at: '2099-12-06T15:00:00Z' });
    expect(await db.prepare('SELECT COUNT(*) AS n FROM opportunities').first('n')).toBe(3);
  });

  it('marks a notice that ages off the page removed and restores it when it comes back', async () => {
    const { db, site } = await firstLoad();
    const original = site.html;
    site.html = original.replace(/<tr>\n<td[^>]*>Sept\. 3[\s\S]*?<\/tr>/, '');
    expect((await stLouisParkBids.run(context(db, site.fetch, NEXT_DAY))).rowsChanged).toBe(1);
    expect(await opportunity(db, RFQ_KEY)).toMatchObject({ removed_at: NEXT_DAY });
    site.html = original;
    await stLouisParkBids.run(context(db, site.fetch, '2099-12-06T15:00:00Z'));
    expect(await opportunity(db, RFQ_KEY)).toMatchObject({ removed_at: null, changed_at: NOW });
  });

  it('marks every bid removed when only other notices remain', async () => {
    const { db, site } = await firstLoad();
    site.html = site.html
      .replace(/<tr>\n<td[^>]*>Nov\. 26[\s\S]*?<tr>\n<td[^>]*>Oct\. 8/, '<tr>\n<td>Oct. 8')
      .replace(/<tr>\n<td[^>]*>Sept\. 3[\s\S]*?<\/tr>/, '');
    expect(await stLouisParkBids.run(context(db, site.fetch, NEXT_DAY))).toEqual({ done: true, cursor: null, rowsChanged: 3 });
  });

  it('reads the seven bid and RFP notices among the 42 on the real page', () => {
    const html = readFileSync(join(import.meta.dirname, '..', 'samples', 'st-louis-park-bids', 'legal-notices.html'), 'utf8');
    const notices = parseNotices(html) ?? [];
    expect(notices).toHaveLength(42);
    const bids = notices.filter((notice) => solicitationType(notice.noticeType) !== null);
    expect(bids.map((notice) => [notice.noticeType, postedOn(notice.published)])).toEqual([
      ['Advertisement for bids', '2026-11-26'],
      ['Request for proposals', '2026-10-22'],
      ['Request for proposals', '2026-10-22'],
      ['Advertisement for bids', '2026-10-08'],
      ['Request for proposal', '2026-09-03'],
      ['Request for proposals', '2026-08-06'],
      ['Advertisement for bids', '2026-07-23'],
    ]);
    expect(toOpportunity(bids[3], 'bid')).toMatchObject({
      title: 'Hamilton House apartments fire doors and electrical replacement project',
      description: 'Advertisement for bids Hamilton House fire doors and electrical replacement project',
    });
  });

  it('reads the first date of a multi-date notice and types only solicitations', () => {
    expect(postedOn('July 30 and Aug. 13, 2026')).toBe('2026-07-30');
    expect(postedOn('Dec. 31, 2026 and Jan. 7, 2027')).toBe('2026-12-31');
    expect(postedOn('Oct. 8, 2026 and Oct. 15, 2026')).toBe('2026-10-08');
    expect(postedOn('Spring 2026')).toBeNull();
    expect(postedOn('')).toBeNull();
    expect(solicitationType('Request for quotes')).toBe('rfq');
    expect(solicitationType('Notice of public hearing')).toBeNull();
  });

  it('skips rows without a linked notice and falls back to the PDF title, then the notice type, for the title', () => {
    const notices = parseNotices(
      '<table><tbody><tr><td>Nov. 0, 2099</td></tr><tr><td>Nov. 1, 2099</td><td>No link</td><td>x</td></tr><tr><td>Nov. 2, 2099</td><td><a href="/a.pdf"><span class="file-info">(PDF)</span></a></td></tr><tr><td>Nov. 2, 2099</td><td><a name="x">Request for proposals</a></td></tr><tr><td></td><td><a href="/files/assets/main/v/1/b.pdf">Request for proposals</a></td></tr></tbody></table>',
    );
    expect(notices).toEqual([
      {
        published: '',
        noticeType: 'Request for proposals',
        pdfUrl: 'https://www.stlouisparkmn.gov/files/assets/main/v/1/b.pdf',
        pdfTitle: null,
        information: null,
      },
    ]);
    const notice = notices?.[0];
    if (notice === undefined) throw new Error('no notice');
    expect(recordId(notice)).toBe('/files/assets/main/b.pdf');
    expect(toOpportunity(notice, 'rfp')).toMatchObject({
      title: 'Request for proposals',
      description: null,
      documents: JSON.stringify([{ title: 'Request for proposals', url: notice.pdfUrl }]),
    });
    expect(toOpportunity({ ...notice, pdfTitle: 'RFP b' }, 'rfp')).toMatchObject({ title: 'RFP b' });
    expect(parseNotices('<p>No table</p>')).toBeNull();
  });

  it('refuses a page with no table rows and an HTTP error', async () => {
    const moved = fakeSite();
    moved.html = '<p>Page not found</p>';
    await expect(stLouisParkBids.run(context(createTestDb(), moved.fetch, NOW))).rejects.toThrow(
      'the page has no legal notices table rows; refusing to mark every row removed',
    );
    moved.html = '<table><tbody></tbody></table>';
    await expect(stLouisParkBids.run(context(createTestDb(), moved.fetch, NOW))).rejects.toThrow('no legal notices table rows');
    const blocked = fakeSite();
    blocked.status = 403;
    await expect(stLouisParkBids.run(context(createTestDb(), blocked.fetch, NOW))).rejects.toThrow(`${PAGE_URL} answered HTTP 403`);
  });

  it('waits for budget before reading anything', async () => {
    const site = fakeSite();
    expect(await stLouisParkBids.run(context(createTestDb(), site.fetch, NOW, 0))).toEqual({ done: false, cursor: null, rowsChanged: 0 });
    expect(site.requests).toEqual([]);
  });
});
