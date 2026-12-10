import { describe, expect, it, vi } from 'vitest';
import { type Bid, bidsBody, callTool, dbWithBids, failingDb, titles } from './bid-rows.js';

const search = (db: D1Database, args: Record<string, unknown>) => callTool(db, 'mndex_search_bids', args);

const SEEN = '2026-11-01T08:00:00Z';

const SAMPLE: Bid[] = [
  {
    source_record_id: 'a',
    first_seen_at: SEEN,
    title: 'Mill and overlay',
    due_at: '2026-12-20T20:00:00Z',
    agency_number: 'B-2026-14',
    state_project_number: '2780-123',
  },
  { source_record_id: 'b', first_seen_at: SEEN, title: 'Sidewalk repair', due_at: '2026-12-10T20:00:00Z', questcdn_id: '9876543' },
  { source_record_id: 'c', first_seen_at: SEEN, title: 'Open, date in prose', due_at: null },
  { source_record_id: 'd', first_seen_at: SEEN, title: 'Old paving', status: 'awarded', due_at: '2026-06-01T20:00:00Z' },
  { source_record_id: 'e', first_seen_at: SEEN, title: 'Closed paving', status: 'closed', due_at: '2026-08-01T20:00:00Z' },
  { source_record_id: 'f', first_seen_at: SEEN, title: 'Gone', due_at: '2026-12-15T20:00:00Z', removed_at: '2026-12-02T08:00:00Z' },
];

describe('mndex_search_bids', () => {
  it('lists open bids soonest due first, undated ones last, leaving out removed ones', async () => {
    const result = await search(await dbWithBids(SAMPLE), { status: 'open' });
    expect(result.isError).toBeFalsy();
    expect(titles(result)).toEqual(['Sidewalk repair', 'Mill and overlay', 'Open, date in prose']);
  });

  it('lists every status latest due first when no status is given', async () => {
    const result = await search(await dbWithBids(SAMPLE), {});
    expect(titles(result)).toEqual(['Mill and overlay', 'Sidewalk repair', 'Closed paving', 'Old paving', 'Open, date in prose']);
  });

  it('filters by status and keyword', async () => {
    const db = await dbWithBids(SAMPLE);
    expect(titles(await search(db, { status: 'awarded' }))).toEqual(['Old paving']);
    expect(titles(await search(db, { keyword: 'paving' }))).toEqual(['Closed paving', 'Old paving']);
  });

  it('finds a bid by agency, QuestCDN or state project number', async () => {
    const db = await dbWithBids(SAMPLE);
    expect(titles(await search(db, { number: 'B-2026-14' }))).toEqual(['Mill and overlay']);
    expect(titles(await search(db, { number: '9876543' }))).toEqual(['Sidewalk repair']);
    expect(titles(await search(db, { number: '2780-123' }))).toEqual(['Mill and overlay']);
  });

  it('filters by a due window, the end left out', async () => {
    const db = await dbWithBids(SAMPLE);
    expect(titles(await search(db, { due_after: '2026-08-01', due_before: '2026-12-20' }))).toEqual(['Sidewalk repair', 'Closed paving']);
    expect(titles(await search(db, { due_after: '2026-12-20T20:00:00Z' }))).toEqual(['Mill and overlay']);
  });

  // Dakota County, 2026-12-10: "Quotes due Dec. 22" with no time is stored as due_text '2026-12-22' and due_at null.
  it('uses a due day with no time in the due window and in the order', async () => {
    const dayOnly: Bid = { source_record_id: 'g', first_seen_at: SEEN, title: 'X-ray inspection', due_at: null, due_text: '2026-12-15' };
    const db = await dbWithBids([...SAMPLE, dayOnly]);
    expect(titles(await search(db, { due_after: '2026-12-15', due_before: '2027-01-01' }))).toEqual([
      'Mill and overlay',
      'X-ray inspection',
    ]);
    expect(titles(await search(db, { due_after: '2026-12-15T18:00:00Z', due_before: '2026-12-16' }))).toEqual(['X-ray inspection']);
    expect(titles(await search(db, { status: 'open' }))).toEqual([
      'Sidewalk repair',
      'X-ray inspection',
      'Mill and overlay',
      'Open, date in prose',
    ]);
  });

  it('applies the shared filters', async () => {
    const db = await dbWithBids([
      { source_record_id: 'x', first_seen_at: SEEN, title: 'Anoka tires', agency_id: 'county-anoka', due_at: '2026-12-10T20:00:00Z' },
      { source_record_id: 'y', first_seen_at: SEEN, title: 'Other', due_at: '2026-12-11T20:00:00Z' },
    ]);
    expect(titles(await search(db, { agency: 'Anoka County' }))).toEqual(['Anoka tires']);
  });

  it('finds a city or county agency by its bare name, with St. and Saint alike', async () => {
    const bid = (title: string, agency_id: string): Bid => ({ source_record_id: title, first_seen_at: SEEN, title, agency_id });
    const db = await dbWithBids([
      bid('Bloomington paving', 'city-bloomington'),
      bid('Dakota salt', 'county-dakota'),
      bid('St. Cloud sweeping', 'city-st-cloud'),
      bid('St. Louis plowing', 'county-st-louis'),
      bid('SPPS roofs', 'saint-paul-public-schools'),
    ]);
    expect(titles(await search(db, { agency: 'Bloomington' }))).toEqual(['Bloomington paving']);
    expect(titles(await search(db, { agency: 'dakota' }))).toEqual(['Dakota salt']);
    expect(titles(await search(db, { agency: 'City of Saint Cloud' }))).toEqual(['St. Cloud sweeping']);
    expect(titles(await search(db, { agency: 'Saint Louis County' }))).toEqual(['St. Louis plowing']);
    expect(titles(await search(db, { agency: 'St. Paul Public Schools' }))).toEqual(['SPPS roofs']);
  });

  it('flags a bid whose due time has passed, whatever its status says', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-12T00:00:00Z'));
    const bids = bidsBody(await search(await dbWithBids(SAMPLE), { status: 'open' })).bids;
    vi.useRealTimers();
    expect(bids.map((bid) => [bid.title, bid.past_due])).toEqual([
      ['Sidewalk repair', true],
      ['Mill and overlay', false],
      ['Open, date in prose', false],
    ]);
  });

  it('pages with next_cursor', async () => {
    const db = await dbWithBids(SAMPLE);
    const first = await search(db, { status: 'open', limit: 2 });
    expect(titles(first)).toEqual(['Sidewalk repair', 'Mill and overlay']);
    expect(bidsBody(first).next_cursor).toBe('2');
    const second = await search(db, { status: 'open', limit: 2, cursor: '2' });
    expect(titles(second)).toEqual(['Open, date in prose']);
    expect(bidsBody(second).next_cursor).toBeNull();
  });

  it('refuses a cursor it did not give, and a bad due date', async () => {
    const db = await dbWithBids([]);
    const result = await search(db, { cursor: '2026-12-03T08:00:00Z|2' });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: 'cursor is not a next_cursor from this tool' }]);
    expect((await search(db, { due_before: 'Friday' })).isError).toBe(true);
  });

  it('reports a database error as a tool error', async () => {
    const result = await search(failingDb(new Error('D1 unavailable')), {});
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: 'The database could not answer; try again shortly.' }]);
  });

  it('reports a non-Error rejection as text', async () => {
    const result = await search(failingDb('down'), {});
    expect(result.content).toEqual([{ type: 'text', text: 'The database could not answer; try again shortly.' }]);
  });
});
