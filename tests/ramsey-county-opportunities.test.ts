import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import {
  dueDate,
  estimateCents,
  LIST_PATH,
  nodeOf,
  parseListing,
  ramseyCountyOpportunities,
  SITE_URL,
  SOURCE_ID,
  toOpportunity,
} from '../src/ingest/ramsey-county-opportunities.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

const FIXTURE = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'ramsey-county-opportunities.json'), 'utf8'));
const NOW = '2026-12-06T15:00:00Z';
const NEXT_DAY = '2026-12-07T15:00:00Z';
const OPEN_PATH = `${LIST_PATH}/example-snow-removal-services`;
const CLOSED_PATH = `${LIST_PATH}/example-shelter-services`;

// Same layout as the live Next.js pages: the Drupal node sits in the page's __NEXT_DATA__ script.
const page = (pageProps: unknown) =>
  `<html><body><div id="__next"></div><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps } })}</script></body></html>`;

function fakeSite() {
  const state = {
    pages: new Map<string, unknown>([
      [LIST_PATH, structuredClone(FIXTURE.listing.pageProps)],
      [OPEN_PATH, structuredClone(FIXTURE.detail.pageProps)],
      [CLOSED_PATH, structuredClone(FIXTURE.closed_detail.pageProps)],
    ]),
    status: 200,
    requests: [] as string[],
  };
  const fetch: SourceFetch = async (url) => {
    state.requests.push(url);
    const props = state.pages.get(url.slice(SITE_URL.length));
    if (props === undefined) return new Response('missing', { status: 404 });
    if (state.status !== 200) return new Response('error', { status: state.status });
    return new Response(page(props));
  };
  return Object.assign(state, { fetch });
}

type Props = { nodeResource: { content: { body: { processed: string } }[] } };
const listingBody = (site: ReturnType<typeof fakeSite>) => (site.pages.get(LIST_PATH) as Props).nodeResource.content[0].body;

function context(db: D1Database, fetch: SourceFetch, now: string, queries = 900): IngestContext {
  return { db, fetch, now, cursor: null, firstLoad: true, budget: { deadline: Date.now() + 60_000, queriesLeft: queries } };
}

async function opportunity(db: D1Database, id: string) {
  return db.prepare('SELECT * FROM opportunities WHERE source_record_id = ?').bind(id).first<Record<string, unknown>>();
}

async function firstLoad() {
  const db = createTestDb();
  const site = fakeSite();
  const result = await ramseyCountyOpportunities.run(context(db, site.fetch, NOW));
  return { db, site, result };
}

describe('ramsey-county-opportunities', () => {
  it('stores each listed opportunity from its own page', async () => {
    const { db, site, result } = await firstLoad();
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 2 });
    expect(site.requests).toEqual([`${SITE_URL}${LIST_PATH}`, `${SITE_URL}${CLOSED_PATH}`, `${SITE_URL}${OPEN_PATH}`]);
    expect(await opportunity(db, '9003')).toMatchObject({
      source_id: SOURCE_ID,
      fetched_at: NOW,
      source_as_of: null,
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
      agency_id: 'county-ramsey',
      department: 'Finance',
      title: 'Example Snow Removal Services',
      description: 'Ramsey County is seeking snow removal services for an example county facility.',
      solicitation_type: 'other',
      status: 'open',
      status_raw: 'Open opportunities',
      due_at: '2026-12-20T21:00:00Z',
      due_text: null,
      county_fips: '27123',
      estimate_cents: 2_500_000,
      contact: 'pat.example@example.gov',
      detail_url: `${SITE_URL}${OPEN_PATH}`,
      documents: JSON.stringify([
        { title: 'Solicitation exhibits', url: 'https://assets.ramseycountymn.gov/files/2026-12/Example-Exhibits.pdf' },
      ]),
    });
    expect(await opportunity(db, '9007')).toMatchObject({
      department: null,
      title: 'Example Shelter Services',
      description: null,
      status: 'closed',
      status_raw: 'Closed opportunities',
      due_at: null,
      due_text: 'Nov. 3, 2026',
      estimate_cents: null,
      contact: null,
      documents: null,
    });
  });

  it('registers a daily source', () => {
    expect(ramseyCountyOpportunities).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
  });

  it('changes nothing on a rerun of the same pages', async () => {
    const { db, site } = await firstLoad();
    const result = await ramseyCountyOpportunities.run(context(db, site.fetch, NEXT_DAY));
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(await opportunity(db, '9003')).toMatchObject({ fetched_at: NEXT_DAY, changed_at: NOW });
  });

  it('closes an open opportunity whose deadline has passed', async () => {
    const { db, site } = await firstLoad();
    const result = await ramseyCountyOpportunities.run(context(db, site.fetch, '2026-12-20T21:00:01Z'));
    expect(result.rowsChanged).toBe(1);
    expect(await opportunity(db, '9003')).toMatchObject({ status: 'closed', status_raw: 'Open opportunities' });
  });

  it('marks an opportunity gone from both lists removed and restores one that comes back', async () => {
    const { db, site } = await firstLoad();
    const body = listingBody(site);
    const original = body.processed;
    body.processed = original.replace(
      /<li><a href="\/businesses\/doing-business-ramsey-county\/example-shelter-services"[\s\S]*?<\/li>/,
      '',
    );
    expect((await ramseyCountyOpportunities.run(context(db, site.fetch, NEXT_DAY))).rowsChanged).toBe(1);
    expect(await opportunity(db, '9007')).toMatchObject({ removed_at: NEXT_DAY });
    body.processed = original;
    await ramseyCountyOpportunities.run(context(db, site.fetch, '2026-12-08T15:00:00Z'));
    expect(await opportunity(db, '9007')).toMatchObject({ removed_at: null, changed_at: NOW });
  });

  it('counts a page in both lists as open and skips links to other sites', () => {
    const listing = {
      id: '1',
      path: LIST_PATH,
      title: 'Listing',
      content: [
        { __typename: 'ParagraphImage' },
        { __typename: 'ParagraphRichText', body: null },
        {
          __typename: 'ParagraphRichText',
          body: {
            processed: `<h2>Open opportunities</h2><ul><li><a href="${OPEN_PATH}">A</a></li><li><a href="https://www.demandstar.com/x">D</a></li></ul><h2>Closed opportunities</h2><ul><li><a href="${OPEN_PATH}">A</a></li></ul>`,
          },
        },
      ],
    };
    expect([...parseListing(listing)]).toEqual([[OPEN_PATH, 'open']]);
    expect(() => parseListing({ ...listing, content: null })).toThrow('the listing has no "Closed opportunities" heading');
  });

  it('reads prose deadlines with or without a time', () => {
    expect(dueDate('Complete and submit the application by 5 p.m. CDT on December 15, 2026. You cannot save.')).toEqual({
      due_at: '2026-12-15T23:00:00Z',
      due_text: null,
    });
    expect(dueDate('Complete and submit the application by 3 p.m. CST on Dec. 15, 2026.')).toEqual({
      due_at: '2026-12-15T21:00:00Z',
      due_text: null,
    });
    expect(dueDate('Proposals must be received by Jan. 9, 2027, at 10:30 a.m.')).toEqual({
      due_at: '2027-01-09T16:30:00Z',
      due_text: null,
    });
    expect(dueDate('Submission of documents does not guarantee funding until signed by the county on May 1, 2027.')).toEqual({
      due_at: null,
      due_text: null,
    });
    expect(dueDate('Applications are due by Smarch 3, 2026.')).toEqual({ due_at: null, due_text: null });
    expect(dueDate('No deadline here.')).toEqual({ due_at: null, due_text: null });
  });

  it('reads a page with no text and a file link with no text', () => {
    const node = { id: '1', path: `${LIST_PATH}/x`, title: 'Example RFP' };
    expect(toOpportunity({ ...node, content: null }, 'open', NOW)).toMatchObject({
      solicitation_type: 'rfp',
      status: 'open',
      due_at: null,
      due_text: null,
      estimate_cents: null,
      documents: null,
    });
    const link = '<a href="https://assets.ramseycountymn.gov/files/x.png"><img src="x.png"></a>';
    expect(
      toOpportunity({ ...node, content: [{ __typename: 'ParagraphRichText', body: { processed: link } }] }, 'open', NOW),
    ).toMatchObject({
      documents: JSON.stringify([
        { title: 'https://assets.ramseycountymn.gov/files/x.png', url: 'https://assets.ramseycountymn.gov/files/x.png' },
      ]),
    });
  });

  it('reads the expected award amount', () => {
    expect(estimateCents('We anticipate awarding one contract up to approximately $73,000 for one year.')).toBe(7_300_000);
    expect(estimateCents('The county will award $1,250.50 in grants.')).toBe(125_050);
    expect(estimateCents('The budget is $50,000.\nWe will award one contract.')).toBeNull();
  });

  it('refuses a page with no page data, an empty listing and an HTTP error', async () => {
    expect(() => nodeOf('<html></html>', 'https://x')).toThrow('https://x has no page data');
    expect(() => nodeOf(page({}), 'https://x')).toThrow('https://x has no page data');
    const empty = fakeSite();
    listingBody(empty).processed = '<h2>Open opportunities</h2><ul></ul><h2>Closed opportunities</h2><ul></ul>';
    await expect(ramseyCountyOpportunities.run(context(createTestDb(), empty.fetch, NOW))).rejects.toThrow(
      'the listing has no opportunities; refusing to mark every one removed',
    );
    const down = fakeSite();
    down.status = 503;
    await expect(ramseyCountyOpportunities.run(context(createTestDb(), down.fetch, NOW))).rejects.toThrow(
      `${SITE_URL}${LIST_PATH} answered HTTP 503`,
    );
  });

  it('waits for budget before reading anything', async () => {
    const site = fakeSite();
    expect(await ramseyCountyOpportunities.run(context(createTestDb(), site.fetch, NOW, 0))).toEqual({
      done: false,
      cursor: null,
      rowsChanged: 0,
    });
    expect(site.requests).toEqual([]);
  });
});
