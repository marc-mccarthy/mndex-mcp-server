import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import type { IngestContext } from '../src/ingest/source.js';
import {
  getallDateTime,
  PAGE_URL,
  parseSolicitations,
  SOURCE_ID,
  solicitationType,
  sppsBids,
  toOpportunity,
} from '../src/ingest/spps-bids.js';
import { createTestDb } from './d1.js';

const FIXTURE: { page_html: string } = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'spps-bids.json'), 'utf8'));
const NOW = '2099-01-02T15:00:00Z';
const NEXT_DAY = '2099-01-03T15:00:00Z';
const SIGN_UP = 'https://erfp.integratise.com/getall/registration_initial_tmp.asp?c=Saint%20Paul%20Public%20Schools%20ISD%20625';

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
  const result = await sppsBids.run(context(db, site.fetch, NOW));
  return { db, site, result };
}

describe('spps-bids', () => {
  it('stores every listed solicitation keyed by number, closing the expired one', async () => {
    const { db, site, result } = await firstLoad();
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 3 });
    expect(site.requests).toEqual([PAGE_URL]);
    expect(await opportunity(db, '99-0901-FAC')).toMatchObject({
      source_id: SOURCE_ID,
      fetched_at: NOW,
      source_as_of: null,
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
      agency_id: 'saint-paul-public-schools',
      title: 'Example Elementary School Roof Replacement Project No. 9999-99-01',
      description: 'Login to Getall to see ITB documents available in ARC in the link at the far-right column....',
      solicitation_type: 'bid',
      agency_number: '99-0901-FAC',
      status: 'open',
      status_raw: 'ITB',
      due_at: '2099-01-20T20:00:00Z',
      due_text: null,
      prebid_at: '2099-01-08T15:00:00Z',
      city_name: 'Saint Paul',
      county_fips: '27123',
      contact: 'Alex Example',
      detail_url: `${SIGN_UP}&p=99-0901-FAC&d=1/20/2099&g=`,
      documents: null,
    });
    expect(await opportunity(db, 'A999001-A')).toMatchObject({
      title: 'Sample Paper Goods & Supplies',
      description: 'Provide paper goods to ISD #625 for School Year 2099-2100 per the RFP document....',
      solicitation_type: 'rfp',
      status: 'open',
      due_at: '2099-07-03T19:00:00Z',
      prebid_at: null,
      contact: 'Sam Sample',
    });
    expect(await opportunity(db, 'A999000-A')).toMatchObject({ status: 'closed', due_at: '2023-05-15T19:00:00Z' });
  });

  it('registers a daily source', () => {
    expect(sppsBids).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
  });

  it('changes nothing on a rerun and closes a bid once its closing time passes', async () => {
    const { db, site } = await firstLoad();
    expect(await sppsBids.run(context(db, site.fetch, NEXT_DAY))).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(await opportunity(db, '99-0901-FAC')).toMatchObject({ fetched_at: NEXT_DAY, changed_at: NOW });
    const later = '2099-01-20T20:00:01Z';
    expect(await sppsBids.run(context(db, site.fetch, later))).toEqual({ done: true, cursor: null, rowsChanged: 1 });
    expect(await opportunity(db, '99-0901-FAC')).toMatchObject({ status: 'closed', changed_at: later });
  });

  it('marks a row that leaves the list removed, restores it when it returns, and empties on an empty table', async () => {
    const { db, site } = await firstLoad();
    const original = site.html;
    site.html = original.replace(/<tr valign="top" class="body">\n<td[^>]*><a[^>]*p=A999000-A[\s\S]*?<\/tr>/, '');
    expect((await sppsBids.run(context(db, site.fetch, NEXT_DAY))).rowsChanged).toBe(1);
    expect(await opportunity(db, 'A999000-A')).toMatchObject({ removed_at: NEXT_DAY });
    site.html = original;
    await sppsBids.run(context(db, site.fetch, '2099-01-04T15:00:00Z'));
    expect(await opportunity(db, 'A999000-A')).toMatchObject({ removed_at: null, changed_at: NOW });
    site.html = original.replace(/<tr valign="top"[\s\S]*$/, '</table>');
    expect(await sppsBids.run(context(db, site.fetch, '2099-01-05T15:00:00Z'))).toEqual({ done: true, cursor: null, rowsChanged: 3 });
  });

  it('reads the three rows of the real page', () => {
    const html = readFileSync(join(import.meta.dirname, '..', 'samples', 'spps-bids', 'agency-specific-open-2026-12-06.html'), 'utf8');
    const rows = parseSolicitations(html) ?? [];
    expect(rows.map((row) => [row.number, row.type, getallDateTime(row.closing), getallDateTime(row.preConference)])).toEqual([
      ['A227657-A', 'ITB', '2023-05-15T19:00:00Z', null],
      ['27-0030-FAC', 'RFP', '2026-12-16T20:00:00Z', '2026-12-01T19:00:00Z'],
      ['27-0032-FAC', 'ITB', '2026-12-22T20:00:00Z', '2026-12-09T14:00:00Z'],
    ]);
    expect(toOpportunity(rows[2], '2026-12-07T00:00:00Z')).toMatchObject({
      title: 'Maxfield Elementary School Electrical Panel and Switchgear Replacement Project No. 4180-26-01',
      status: 'open',
    });
  });

  it('reads GetAll times and types', () => {
    expect(getallDateTime('12/22/2026 at 00:30 Hours CST')).toBe('2026-12-22T06:30:00Z');
    expect(getallDateTime('12/22/2026 at 12:00 Hours CST')).toBe('2026-12-22T18:00:00Z');
    expect(getallDateTime('12/22/2026 at 24:00 Hours CST')).toBeNull();
    expect(getallDateTime('--')).toBeNull();
    expect(solicitationType('itb')).toBe('bid');
    expect(solicitationType('RFQ')).toBe('rfq');
    expect(solicitationType('RFI')).toBe('rfi');
    expect(solicitationType('Auction')).toBe('other');
  });

  it('skips short or unnumbered rows and keeps a row without a link or a readable closing time open', () => {
    const cells = (name: string, closing: string) =>
      `<tr><td>${name}</td><td></td><td></td><td></td><td>${closing}</td><td>--</td><td></td></tr>`;
    const rows = parseSolicitations(
      `<table id="myTable1"><tr><td>X-1 - Short</td></tr>${cells('No number', '')}${cells('', '')}${cells('X-2 - Plain', 'TBD')}</table>`,
    );
    expect(rows).toEqual([
      { number: 'X-2', title: 'Plain', type: '', buyer: null, synopsis: null, closing: 'TBD', preConference: '--', link: null },
    ]);
    const row = rows?.[0];
    if (row === undefined) throw new Error('no row');
    expect(toOpportunity(row, NOW)).toMatchObject({
      solicitation_type: 'other',
      status: 'open',
      status_raw: null,
      due_at: null,
      detail_url: PAGE_URL,
    });
  });

  it('reads blank closing and pre-conference cells as empty, leaving the bid open with no times', () => {
    const rows = parseSolicitations(
      '<table id="myTable1"><tr><td>X-3 - Blank</td><td>RFP</td><td></td><td></td><td> </td><td></td><td></td></tr></table>',
    );
    expect(rows).toEqual([expect.objectContaining({ number: 'X-3', closing: '', preConference: '' })]);
    expect(toOpportunity((rows ?? [])[0], NOW)).toMatchObject({ status: 'open', due_at: null, prebid_at: null });
  });

  it('refuses a page with no table and an HTTP error', async () => {
    const moved = fakeSite();
    moved.html = '<p>Page not found</p>';
    await expect(sppsBids.run(context(createTestDb(), moved.fetch, NOW))).rejects.toThrow(
      'the page has no solicitations table; refusing to mark every row removed',
    );
    const blocked = fakeSite();
    blocked.status = 500;
    await expect(sppsBids.run(context(createTestDb(), blocked.fetch, NOW))).rejects.toThrow(`${PAGE_URL} answered HTTP 500`);
  });

  it('waits for budget before reading anything', async () => {
    const site = fakeSite();
    expect(await sppsBids.run(context(createTestDb(), site.fetch, NOW, 0))).toEqual({ done: false, cursor: null, rowsChanged: 0 });
    expect(site.requests).toEqual([]);
  });
});
