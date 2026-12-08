import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dakotaCountyBids, dueDate, LIST_PATH, listItems, SITE_URL, SOURCE_ID, toOpportunity } from '../src/ingest/dakota-county-bids.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

const FIXTURE = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'dakota-county-bids.json'), 'utf8'));
const NOW = '2026-12-06T15:00:00Z';
const NEXT_DAY = '2026-12-07T15:00:00Z';
const SNOW = `${LIST_PATH}/example-snow-plowing`;
const TREE = `${LIST_PATH}/example-tree-care`;
const ITEM = { path: SNOW, title: 'Example', link: { url: '/businesses/bid-proposals-information/example' } };

type Listing = { linklist: { items: { path: string }[] } };

function fakeSite() {
  const state = {
    models: new Map<string, unknown>([
      [LIST_PATH, structuredClone(FIXTURE.listing)],
      [SNOW, structuredClone(FIXTURE.detail)],
      [TREE, structuredClone(FIXTURE.tree_care_detail)],
    ]),
    status: 200,
    requests: [] as string[],
  };
  const fetch: SourceFetch = async (url) => {
    state.requests.push(url);
    if (state.status !== 200) return new Response('error', { status: state.status });
    const model = state.models.get(url.slice(SITE_URL.length, -'.model.json'.length));
    return model === undefined ? new Response('missing', { status: 404 }) : Response.json(model);
  };
  return Object.assign(state, { fetch });
}

const listing = (site: ReturnType<typeof fakeSite>) => site.models.get(LIST_PATH) as Listing;

function context(db: D1Database, fetch: SourceFetch, now: string, queries = 900): IngestContext {
  return { db, fetch, now, cursor: null, firstLoad: true, budget: { deadline: Date.now() + 60_000, queriesLeft: queries } };
}

async function opportunity(db: D1Database, id: string) {
  return db.prepare('SELECT * FROM opportunities WHERE source_record_id = ?').bind(id).first<Record<string, unknown>>();
}

async function firstLoad() {
  const db = createTestDb();
  const site = fakeSite();
  const result = await dakotaCountyBids.run(context(db, site.fetch, NOW));
  return { db, site, result };
}

describe('dakota-county-bids', () => {
  it('stores each listed request from its own model export', async () => {
    const { db, site, result } = await firstLoad();
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 2 });
    expect(site.requests).toEqual([`${SITE_URL}${LIST_PATH}.model.json`, `${SITE_URL}${SNOW}.model.json`, `${SITE_URL}${TREE}.model.json`]);
    expect(await opportunity(db, SNOW)).toMatchObject({
      source_id: SOURCE_ID,
      fetched_at: NOW,
      source_as_of: '2026-11-18T11:06:40Z',
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
      agency_id: 'county-dakota',
      title: 'Example Snow Plowing Services',
      description: 'Dakota County is seeking proposals from qualified contractors to plow an example county lot.',
      solicitation_type: 'rfp',
      status: 'open',
      due_at: null,
      due_text: '2026-12-20',
      county_fips: '27037',
      contact: 'Pat Example, Facilities Management; Email: pat.example@example.gov',
      detail_url: `${SITE_URL}/businesses/bid-proposals-information/example-snow-plowing`,
      documents: JSON.stringify([
        {
          title: 'RFP - Example Snow Plowing Services',
          url: `${SITE_URL}/content/dam/site/main/documents/purchasing/rfp-documents/RFPExampleSnowPlowing.pdf`,
        },
      ]),
    });
    expect(await opportunity(db, TREE)).toMatchObject({
      title: 'Example Tree Care',
      description: 'Dakota County is seeking quotes for tree care at an example park.',
      solicitation_type: 'rfq',
      status: 'open',
      due_at: '2027-01-05T20:30:00Z',
      due_text: null,
      contact: 'Lee Example; Email: lee.example@example.gov',
      documents: null,
    });
    expect(await db.prepare('SELECT count(*) AS n FROM opportunities').first('n')).toBe(2);
  });

  it('registers a daily source', () => {
    expect(dakotaCountyBids).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
  });

  it('changes nothing on a rerun of the same pages', async () => {
    const { db, site } = await firstLoad();
    expect(await dakotaCountyBids.run(context(db, site.fetch, NEXT_DAY))).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(await opportunity(db, SNOW)).toMatchObject({ fetched_at: NEXT_DAY, changed_at: NOW });
  });

  it('closes a request once its due day or time has passed', async () => {
    const { db, site } = await firstLoad();
    expect((await dakotaCountyBids.run(context(db, site.fetch, '2026-12-21T05:59:59Z'))).rowsChanged).toBe(0);
    expect((await dakotaCountyBids.run(context(db, site.fetch, '2026-12-21T06:00:00Z'))).rowsChanged).toBe(1);
    expect(await opportunity(db, SNOW)).toMatchObject({ status: 'closed' });
    expect(await opportunity(db, TREE)).toMatchObject({ status: 'open' });
    await dakotaCountyBids.run(context(db, site.fetch, '2027-01-05T20:30:01Z'));
    expect(await opportunity(db, TREE)).toMatchObject({ status: 'closed' });
  });

  it('marks a request gone from the listing removed and restores one that comes back', async () => {
    const { db, site } = await firstLoad();
    const items = listing(site).linklist.items;
    const [dropped] = items.splice(1, 1);
    expect((await dakotaCountyBids.run(context(db, site.fetch, NEXT_DAY))).rowsChanged).toBe(1);
    expect(await opportunity(db, TREE)).toMatchObject({ removed_at: NEXT_DAY });
    items.splice(1, 0, dropped);
    await dakotaCountyBids.run(context(db, site.fetch, '2026-12-08T15:00:00Z'));
    expect(await opportunity(db, TREE)).toMatchObject({ removed_at: null, changed_at: NOW });
  });

  it('reads due dates without a year from the last edit', () => {
    expect(dueDate('Proposals due: Dec. 15', '2026-11-20')).toEqual({ day: '2026-12-15', due_at: null, due_text: '2026-12-15' });
    expect(dueDate('Proposals due: Jan. 9', '2026-11-20')).toEqual({ day: '2027-01-09', due_at: null, due_text: '2027-01-09' });
    expect(dueDate('Quotes due: November 20 at 2 p.m.', '2026-11-20')).toEqual({
      day: '2026-11-20',
      due_at: '2026-11-20T20:00:00Z',
      due_text: null,
    });
    expect(dueDate('Bids due: Jan. 9, 2026', '2026-11-20')).toEqual({ day: '2026-01-09', due_at: null, due_text: '2026-01-09' });
    expect(dueDate('Proposals due: Smarch 3', '2026-11-20')).toEqual({ day: null, due_at: null, due_text: null });
    expect(dueDate('Proposals due: soon', '2026-11-20')).toEqual({ day: null, due_at: null, due_text: null });
    expect(dueDate('No deadline here.', '2026-11-20')).toEqual({ day: null, due_at: null, due_text: null });
  });

  it('reads pages with no text, no description, an empty email paragraph or an empty file link', () => {
    const page = { title: 'Example Services', lastModifiedDate: 1795000000000 };
    expect(toOpportunity(ITEM, page, NOW)).toMatchObject({
      title: 'Example Services',
      description: null,
      solicitation_type: 'other',
      status: 'open',
      due_text: null,
      contact: null,
      documents: null,
    });
    const richtext = (text?: string) => ({ ':type': 'mndakotacountywebsite/components/richtext', text });
    const html =
      '<p><a href="mailto:x@example.gov"></a></p><p><a href="https://dakotacountymn.gov/content/dam/x.pdf"><img src="x.png"></a></p>';
    expect(toOpportunity(ITEM, { ...page, a: richtext(), b: [richtext(html)] }, NOW)).toMatchObject({
      contact: null,
      documents: JSON.stringify([
        { title: 'https://dakotacountymn.gov/content/dam/x.pdf', url: 'https://dakotacountymn.gov/content/dam/x.pdf' },
      ]),
    });
  });

  it('reads link lists with no items', () => {
    expect(listItems({ ':type': 'mndakotacountywebsite/components/linklist' })).toEqual([]);
    expect(listItems(null)).toEqual([]);
  });

  it('refuses an empty listing and an HTTP error', async () => {
    const empty = fakeSite();
    listing(empty).linklist.items = [];
    await expect(dakotaCountyBids.run(context(createTestDb(), empty.fetch, NOW))).rejects.toThrow(
      'the listing has no requests; refusing to mark every one removed',
    );
    const gone = fakeSite();
    gone.models.delete(TREE);
    await expect(dakotaCountyBids.run(context(createTestDb(), gone.fetch, NOW))).rejects.toThrow(
      `${SITE_URL}${TREE}.model.json answered HTTP 404`,
    );
    const down = fakeSite();
    down.status = 503;
    await expect(dakotaCountyBids.run(context(createTestDb(), down.fetch, NOW))).rejects.toThrow(
      `${SITE_URL}${LIST_PATH}.model.json answered HTTP 503`,
    );
  });

  it('waits for budget before reading anything', async () => {
    const site = fakeSite();
    expect(await dakotaCountyBids.run(context(createTestDb(), site.fetch, NOW, 0))).toEqual({ done: false, cursor: null, rowsChanged: 0 });
    expect(site.requests).toEqual([]);
  });
});
