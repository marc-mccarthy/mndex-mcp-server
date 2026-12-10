import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  bloomingtonBids,
  deadlineToIso,
  LIST_URL,
  parseBidPage,
  requestType,
  SOURCE_ID,
  solicitationType,
} from '../src/ingest/bloomington-bids.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

interface OpenBid {
  title: string;
  path: string;
  body: string;
  deadline_datetime: string | null;
  deadline_text: string | null;
  project_number: string | null;
}
interface ClosedBid {
  title: string;
  path: string;
}

const SAMPLE_DETAIL = readFileSync(
  join(import.meta.dirname, '..', 'samples', 'bloomington-bids', '26-56-it-ticketing-system.html'),
  'utf8',
);
const FIXTURE = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'bloomington-bids.json'), 'utf8'));
const NOW = '2026-12-06T15:00:00Z';
const NEXT_DAY = '2026-12-07T15:00:00Z';
const HERE_URL = 'https://bloomingtonmn.bidsandtenders.net/Module/Tenders/en/Tender/Detail/00000000-0000-0000-0000-000000000001';

// Same layout as the live Drupal page: an open-bids view, then a recently-closed view, each in its own section.
function openRow(bid: OpenBid): string {
  const deadline =
    bid.deadline_datetime === null
      ? ''
      : `<div class="views-field views-field-field-deadline"><span class="views-label views-label-field-deadline">Deadline for Responses: </span><div class="field-content">	<time datetime="${bid.deadline_datetime}">${bid.deadline_text}</time>
</div></div>`;
  const number =
    bid.project_number === null
      ? ''
      : `<div class="views-field views-field-field-project-number"><span class="views-label views-label-field-project-number">Project Number: </span><div class="field-content">${bid.project_number}</div></div>`;
  return `<div class="views-row">
<div class="views-field views-field-title"><h2 class="field-content"><a href="${bid.path}" hreflang="en">${bid.title}</a></h2></div><div class="views-field views-field-body"><div class="field-content">${bid.body}</div></div><div class="views-field views-field-field-external-bid"><div class="field-content"></div></div>${deadline}${number}
</div>`;
}

const closedRow = (bid: ClosedBid) =>
  `<div class="views-row">
<div class="views-field views-field-title"><h3 class="field-content"><a href="${bid.path}" hreflang="en">${bid.title}</a></h3></div>
</div>`;

function pageHtml(open: OpenBid[] | null, closed: ClosedBid[] | null): string {
  const view = (name: string, header: string, rows: string) =>
    `<div class="section-item"><div class="widget-wrapper"><div class="views-element-container"><div class="view bids ${name} js-view-dom-id-1">${header}
<div class="view-content">${rows}</div></div></div></div></div>`;
  return `<html><body><h2 class="block-title">Bids and Requests for Proposals</h2>
${open === null ? '' : view('open-bids', '', open.map(openRow).join(''))}
${closed === null ? '' : view('recently-closed', '<div class="view-header"><h2 class="block-title">Recently Closed</h2></div>', closed.map(closedRow).join(''))}
<div class="section-item"><h2 class="block-title">Contact Information</h2><h3>Purchasing</h3></div></body></html>`;
}

function fakeSite() {
  const state = {
    open: structuredClone(FIXTURE.open) as OpenBid[],
    closed: structuredClone(FIXTURE.recently_closed) as ClosedBid[],
    raw: null as string | null,
    status: 200,
    details: {} as Record<string, string | number>,
    requests: [] as string[],
  };
  const fetch: SourceFetch = async (url) => {
    state.requests.push(url);
    const detail = state.details[new URL(url).pathname];
    if (detail === 0) throw new Error('connection reset');
    if (typeof detail === 'number') return new Response('error', { status: detail });
    if (detail !== undefined) return new Response(detail);
    if (url !== LIST_URL) throw new Error(`unexpected request ${url}`);
    if (state.status !== 200) return new Response('error', { status: state.status });
    return new Response(state.raw ?? pageHtml(state.open, state.closed));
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
  const result = await bloomingtonBids.run(context(db, site.fetch, NOW));
  return { db, site, result };
}

describe('bloomington-bids', () => {
  it('stores open and recently closed bids from the one page', async () => {
    const { db, site, result } = await firstLoad();
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 4 });
    expect(site.requests).toEqual([LIST_URL]);
    expect(await opportunity(db, '99-66')).toMatchObject({
      source_id: SOURCE_ID,
      fetched_at: NOW,
      source_as_of: null,
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
      agency_id: 'city-bloomington',
      department: null,
      title: 'Example Safety Consultant RFP',
      description: 'The City is seeking proposals for an example consultant.\nSee the formal project listing HERE',
      solicitation_type: 'rfp',
      agency_number: '99-66',
      status: 'open',
      status_raw: 'Open',
      due_at: '2099-01-22T17:00:00Z',
      due_text: null,
      city_name: 'Bloomington',
      county_fips: '27053',
      detail_url: 'https://www.bloomingtonmn.gov/fin/bids/99-66-example-safety-consultant-rfp',
      documents: JSON.stringify([{ title: 'HERE', url: HERE_URL }]),
    });
    expect(await opportunity(db, '/pur/bids/example-mural-request-qualifications-rfq')).toMatchObject({
      title: 'Example Mural Request for Qualifications (RFQ)',
      solicitation_type: 'rfq',
      agency_number: null,
      due_at: '2099-01-22T05:59:00Z',
      documents: null,
    });
    expect(await opportunity(db, '99-56')).toMatchObject({
      title: 'EXAMPLE TICKETING SYSTEM',
      description: null,
      solicitation_type: 'other',
      agency_number: '99-56',
      status: 'closed',
      status_raw: 'Recently Closed',
      due_at: null,
      detail_url: 'https://www.bloomingtonmn.gov/fin/bids/99-56-example-ticketing-system',
    });
    expect(await opportunity(db, '/node/99999')).toMatchObject({ title: 'Request for Qualifications Example Panel', agency_number: null });
  });

  // 26-65 "Request for Quotes" (2026-12-10) has no type in its title; its page says it under Request Type.
  it("reads an open bid's type from its page when the title has none, and keeps it once the bid closes", async () => {
    const db = createTestDb();
    const site = fakeSite();
    const plow = { title: '99-65 Example Plow Service', path: '/pur/bids/99-65-example-plow' };
    site.open.push({
      ...plow,
      body: 'Plow work.',
      deadline_datetime: '2099-01-22T11:00:00Z',
      deadline_text: 'Jan 22',
      project_number: null,
    });
    site.details[plow.path] = SAMPLE_DETAIL;
    await bloomingtonBids.run(context(db, site.fetch, NOW));
    expect(site.requests).toEqual([LIST_URL, `https://www.bloomingtonmn.gov${plow.path}`]);
    expect(await opportunity(db, '99-65')).toMatchObject({ status: 'open', solicitation_type: 'rfp', changed_at: NOW });
    site.requests.length = 0;
    expect((await bloomingtonBids.run(context(db, site.fetch, NEXT_DAY))).rowsChanged).toBe(0);
    expect(site.requests).toEqual([LIST_URL]);
    site.open.pop();
    site.closed.push(plow);
    await bloomingtonBids.run(context(db, site.fetch, '2026-12-08T15:00:00Z'));
    expect(await opportunity(db, '99-65')).toMatchObject({ status: 'closed', solicitation_type: 'rfp' });
  });

  // samples/bloomington-bids/26-56-it-ticketing-system.html: a wrapper div names the field first, then the value's div.
  it('reads the request type of a real bid page', () => {
    expect(requestType(SAMPLE_DETAIL)).toBe('rfp');
    expect(requestType('<p>none</p>')).toBe('other');
  });

  it("keeps the title's type when a bid page fails or names no type", async () => {
    const db = createTestDb();
    const site = fakeSite();
    site.open.push(
      {
        title: '99-71 Example Fence',
        path: '/pur/bids/99-71',
        body: 'Fence.',
        deadline_datetime: null,
        deadline_text: null,
        project_number: null,
      },
      {
        title: '99-72 Example Gate',
        path: '/pur/bids/99-72',
        body: 'Gate.',
        deadline_datetime: null,
        deadline_text: null,
        project_number: null,
      },
    );
    site.details['/pur/bids/99-71'] = 503;
    site.details['/pur/bids/99-72'] = 0;
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await bloomingtonBids.run(context(db, site.fetch, NOW));
    expect(log.mock.calls.map(([line]) => line)).toEqual([
      `[mndex] ${SOURCE_ID}: https://www.bloomingtonmn.gov/pur/bids/99-71 answered HTTP 503; its type stays other`,
      `[mndex] ${SOURCE_ID}: https://www.bloomingtonmn.gov/pur/bids/99-72 could not be read (connection reset); its type stays other`,
    ]);
    log.mockRestore();
    expect(await opportunity(db, '99-71')).toMatchObject({ solicitation_type: 'other' });
    expect(await opportunity(db, '99-72')).toMatchObject({ solicitation_type: 'other' });
  });

  it('registers a daily source', () => {
    expect(bloomingtonBids).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
  });

  it('changes nothing on a rerun of the same page', async () => {
    const { db, site } = await firstLoad();
    const result = await bloomingtonBids.run(context(db, site.fetch, NEXT_DAY));
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(await opportunity(db, '99-66')).toMatchObject({ fetched_at: NEXT_DAY, changed_at: NOW });
  });

  it('keeps the open text when a bid moves to Recently Closed', async () => {
    const { db, site } = await firstLoad();
    const [moved] = site.open.splice(0, 1);
    site.closed.push({ title: moved.title, path: moved.path });
    const result = await bloomingtonBids.run(context(db, site.fetch, NEXT_DAY));
    expect(result.rowsChanged).toBe(1);
    expect(await opportunity(db, '99-66')).toMatchObject({
      status: 'closed',
      status_raw: 'Recently Closed',
      changed_at: NEXT_DAY,
      description: 'The City is seeking proposals for an example consultant.\nSee the formal project listing HERE',
      due_at: '2099-01-22T17:00:00Z',
      documents: JSON.stringify([{ title: 'HERE', url: HERE_URL }]),
    });
  });

  it('closes an open bid whose deadline has passed', async () => {
    const { db, site } = await firstLoad();
    const result = await bloomingtonBids.run(context(db, site.fetch, '2099-01-22T17:00:01Z'));
    expect(result.rowsChanged).toBe(2);
    expect(await opportunity(db, '99-66')).toMatchObject({ status: 'closed', status_raw: 'Open' });
  });

  it('marks bids gone from both lists removed and restores one that comes back', async () => {
    const { db, site } = await firstLoad();
    const dropped = site.closed.pop() as ClosedBid;
    expect((await bloomingtonBids.run(context(db, site.fetch, NEXT_DAY))).rowsChanged).toBe(1);
    expect(await opportunity(db, '/node/99999')).toMatchObject({ removed_at: NEXT_DAY });
    site.closed.push(dropped);
    await bloomingtonBids.run(context(db, site.fetch, '2026-12-08T15:00:00Z'));
    expect(await opportunity(db, '/node/99999')).toMatchObject({ removed_at: null, changed_at: NOW });
  });

  it('lets an open row win over a recently closed row with the same key', () => {
    const open = structuredClone(FIXTURE.open) as OpenBid[];
    const html = pageHtml(open, [{ title: '99-66 Old Title', path: '/fin/bids/old' }]);
    expect(parseBidPage(html, NOW).get('99-66')).toMatchObject({ status: 'open', title: 'Example Safety Consultant RFP' });
  });

  it('reads rows with no deadline, an unreadable deadline, a number only in the title or an empty link', () => {
    const html = pageHtml(
      [
        { title: '99-70 Example Bid', path: '/fin/bids/a', body: '', deadline_datetime: null, deadline_text: null, project_number: null },
        {
          title: 'Example Quote',
          path: '/fin/bids/b',
          body: '<p><a href="/files/b.pdf"></a></p>',
          deadline_datetime: 'soon',
          deadline_text: 'When ready',
          project_number: null,
        },
        { title: '', path: '/fin/bids/c', body: '', deadline_datetime: null, deadline_text: null, project_number: null },
      ],
      null,
    );
    const bids = parseBidPage(html, NOW);
    expect(bids.get('99-70')).toMatchObject({
      title: 'Example Bid',
      agency_number: '99-70',
      status: 'open',
      due_at: null,
      due_text: null,
      description: null,
    });
    expect(bids.get('/fin/bids/b')).toMatchObject({
      status: 'open',
      due_at: null,
      due_text: 'When ready',
      documents: JSON.stringify([{ title: '/files/b.pdf', url: 'https://www.bloomingtonmn.gov/files/b.pdf' }]),
    });
    expect(bids.get('/fin/bids/c')).toMatchObject({ title: '/fin/bids/c' });
  });

  it('reads solicitation types and Central deadlines', () => {
    expect(
      ['Example RFI', 'Request for Developer Interest', 'Example Bids', 'Request for Quote', 'Request for Proposal'].map(solicitationType),
    ).toEqual(['rfi', 'rfi', 'bid', 'rfq', 'rfp']);
    expect(deadlineToIso('2026-07-01T00:30:00Z')).toBe('2026-07-01T05:30:00Z');
    expect(deadlineToIso('2026-07-01T12:00:00Z')).toBe('2026-07-01T17:00:00Z');
    expect(deadlineToIso(undefined)).toBeNull();
  });

  it('refuses an empty page, a row with no link and an HTTP error', async () => {
    expect(() => parseBidPage(pageHtml([], []), NOW)).toThrow('refusing to mark every bid removed');
    expect(() => parseBidPage(pageHtml(null, null), NOW)).toThrow('refusing to mark every bid removed');
    expect(() => parseBidPage('<div class="view bids open-bids x"><div class="views-row"></div>', NOW)).toThrow('has no title link: ');
    expect(() => parseBidPage('<div class="view bids open-bids x"><div class="views-row">Stray text</div>', NOW)).toThrow(
      'has no title link: Stray text',
    );
    const db = createTestDb();
    const site = fakeSite();
    site.status = 503;
    await expect(bloomingtonBids.run(context(db, site.fetch, NOW))).rejects.toThrow(`${LIST_URL} answered HTTP 503`);
  });

  it('waits for budget before reading anything', async () => {
    const site = fakeSite();
    expect(await bloomingtonBids.run(context(createTestDb(), site.fetch, NOW, 0))).toEqual({ done: false, cursor: null, rowsChanged: 0 });
    expect(site.requests).toEqual([]);
  });
});
