import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { burnsvilleBids, PAGE_URL, parseRfps, recordId, SOURCE_ID } from '../src/ingest/burnsville-bids.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

const FIXTURE: { page_html: string } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'burnsville-bids.json'), 'utf8'),
);
const NOW = '2099-07-20T15:00:00Z';
const NEXT_DAY = '2099-07-21T15:00:00Z';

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
  const result = await burnsvilleBids.run(context(db, site.fetch, NOW));
  return { db, site, result };
}

describe('burnsville-bids', () => {
  it('stores each RFP under the Requests for Proposal heading, keyed by project number', async () => {
    const { db, site, result } = await firstLoad();
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 2 });
    expect(site.requests).toEqual([PAGE_URL]);
    const pdf = 'https://www.burnsvillemn.gov/DocumentCenter/View/99001/Example-Park-Playground-Replacement-RFP-99-409';
    expect(await opportunity(db, '99-409')).toMatchObject({
      source_id: SOURCE_ID,
      fetched_at: NOW,
      source_as_of: null,
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
      agency_id: 'city-burnsville',
      title: 'Example Park Playground Replacement RFP',
      description: null,
      solicitation_type: 'rfp',
      agency_number: '99-409',
      status: 'open',
      due_at: null,
      due_text: null,
      city_name: 'Burnsville',
      county_fips: '27037',
      detail_url: PAGE_URL,
      documents: JSON.stringify([{ title: 'Example Park Playground Replacement RFP', url: pdf }]),
    });
    expect(await opportunity(db, '99-410')).toMatchObject({ title: 'Example Second Park Playground Replacement & Surfacing' });
    expect(await db.prepare('SELECT COUNT(*) AS n FROM opportunities').first('n')).toBe(2);
  });

  it('registers a daily source', () => {
    expect(burnsvilleBids).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
  });

  it('changes nothing on a rerun of the same page', async () => {
    const { db, site } = await firstLoad();
    expect(await burnsvilleBids.run(context(db, site.fetch, NEXT_DAY))).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(await opportunity(db, '99-409')).toMatchObject({ fetched_at: NEXT_DAY, changed_at: NOW });
  });

  it('marks an RFP that leaves the page removed and restores it when it comes back', async () => {
    const { db, site } = await firstLoad();
    const original = site.html;
    site.html = original.replace(/<p><a href="\/DocumentCenter\/View\/99002[\s\S]*?<\/p>/, '');
    expect((await burnsvilleBids.run(context(db, site.fetch, NEXT_DAY))).rowsChanged).toBe(1);
    expect(await opportunity(db, '99-410')).toMatchObject({ removed_at: NEXT_DAY });
    site.html = original;
    await burnsvilleBids.run(context(db, site.fetch, '2099-07-22T15:00:00Z'));
    expect(await opportunity(db, '99-410')).toMatchObject({ removed_at: null, changed_at: NOW });
  });

  it('marks every RFP removed when the section is empty', async () => {
    const { db, site } = await firstLoad();
    site.html = site.html.replace(/(Requests for Proposal<\/h2>)[\s\S]*?(\n\s*<\/div>)/, '$1<p><br></p>$2');
    expect(await burnsvilleBids.run(context(db, site.fetch, NEXT_DAY))).toEqual({ done: true, cursor: null, rowsChanged: 2 });
  });

  it('reads the six RFPs on the real page and nothing from other sections', () => {
    const html = readFileSync(join(import.meta.dirname, '..', 'samples', 'burnsville-bids', 'bids-and-rfps.html'), 'utf8');
    const rfps = parseRfps(html);
    expect(rfps?.map(recordId)).toEqual(['27-409', '27-410', '27-414', '27-412', '27-413', '27-411']);
    expect(rfps?.[2]).toEqual({
      project: '27-414',
      title: 'Echo Park Playground Replacement',
      url: 'https://www.burnsvillemn.gov/DocumentCenter/View/35290/Echo-Park-Playground-Replacement-RFP-27-414',
    });
  });

  it('keys an unnumbered RFP by its document id, else by its link, and skips empty links', () => {
    const rfps = parseRfps(
      '<h2>Requests for Proposals</h2><p><a href="/DocumentCenter/View/99003/X">Example Audit Services RFP</a></p><p><a href="https://example.com/rfp.pdf">Example Fleet RFP</a></p><p><a href="/x"><img src="i.png"></a></p>',
    );
    expect(rfps?.map((rfp) => [rfp.project, rfp.title, recordId(rfp)])).toEqual([
      [null, 'Example Audit Services RFP', 'document:99003'],
      [null, 'Example Fleet RFP', 'https://example.com/rfp.pdf'],
    ]);
    expect(parseRfps('<p>No heading</p>')).toBeNull();
  });

  it('refuses a page with no Requests for Proposal heading and an HTTP error', async () => {
    const moved = fakeSite();
    moved.html = '<p>Moved.</p>';
    await expect(burnsvilleBids.run(context(createTestDb(), moved.fetch, NOW))).rejects.toThrow(
      'the page has no Requests for Proposal heading; refusing to mark every row removed',
    );
    const down = fakeSite();
    down.status = 503;
    await expect(burnsvilleBids.run(context(createTestDb(), down.fetch, NOW))).rejects.toThrow(`${PAGE_URL} answered HTTP 503`);
  });

  it('waits for budget before reading anything', async () => {
    const site = fakeSite();
    expect(await burnsvilleBids.run(context(createTestDb(), site.fetch, NOW, 0))).toEqual({ done: false, cursor: null, rowsChanged: 0 });
    expect(site.requests).toEqual([]);
  });
});
