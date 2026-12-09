import { afterEach, describe, expect, it, vi } from 'vitest';
import { SOURCES } from '../src/ingest/scheduler.js';
import { SOURCE_INFO, sourceRef } from '../src/tools/sources.js';
import { type Bid, bidsBody as body, callTool, dbWithBids as dbWith, failingDb, titles } from './bid-rows.js';

const callNewBids = (db: D1Database, args: Record<string, unknown>) => callTool(db, 'mndex_new_bids', args);

const SAMPLE: Bid[] = [
  { source_record_id: 'a', first_seen_at: '2026-11-20T08:00:00Z', title: 'Old roof bid' },
  {
    source_record_id: 'b',
    first_seen_at: '2026-12-02T08:00:00Z',
    title: 'Street paving 100% project',
    agency_id: 'city-bloomington',
    solicitation_type: 'bid',
    category: 'Construction - Streets',
    city_name: 'Bloomington',
    county_fips: '27053',
  },
  {
    source_id: 'anoka-county-bids',
    source_record_id: 'c',
    first_seen_at: '2026-12-03T08:00:00Z',
    title: 'Fleet tires',
    description: 'Tires for snow_plows',
    agency_id: 'county-anoka',
    solicitation_type: 'rfp',
    category: 'Supplies',
    county_fips: '27003',
  },
  { source_record_id: 'd', first_seen_at: '2026-12-04T08:00:00Z', title: 'Withdrawn bid', removed_at: '2026-12-05T08:00:00Z' },
];

describe('mndex_new_bids', () => {
  it('lists bids first seen since a date, newest first, leaving out removed ones', async () => {
    const result = await callNewBids(await dbWith(SAMPLE), { since: '2026-12-01' });
    expect(result.isError).toBeFalsy();
    expect(titles(result)).toEqual(['Fleet tires', 'Street paving 100% project']);
    expect(body(result).next_cursor).toBeNull();
  });

  it('takes a UTC time as the start', async () => {
    const result = await callNewBids(await dbWith(SAMPLE), { since: '2026-12-02T08:00:01Z' });
    expect(titles(result)).toEqual(['Fleet tires']);
  });

  it('gives each bid its fields, documents, estimate and source', async () => {
    const db = await dbWith([
      {
        source_record_id: 'e',
        first_seen_at: '2026-12-02T08:00:00Z',
        title: 'Park shelter',
        estimate_cents: 12_345_678,
        detail_url: 'https://example.test/bids/e',
        documents: JSON.stringify([{ title: 'Plans', url: 'https://example.test/plans.pdf' }]),
        source_as_of: '2026-12-01T00:00:00Z',
      },
      { source_record_id: 'f', first_seen_at: '2026-12-01T08:00:00Z', title: 'Salt' },
    ]);
    const [shelter, salt] = body(await callNewBids(db, { since: '2026-12-01' })).bids;
    expect(shelter).toMatchObject({
      title: 'Park shelter',
      status: 'open',
      estimate_dollars: 123_456.78,
      documents: [{ title: 'Plans', url: 'https://example.test/plans.pdf' }],
      first_seen_at: '2026-12-02T08:00:00Z',
      source: {
        id: 'bloomington-bids',
        name: 'City of Bloomington bids and requests for proposals',
        link: 'https://example.test/bids/e',
        as_of: '2026-12-01T00:00:00Z',
      },
    });
    expect(salt).toMatchObject({
      estimate_dollars: null,
      documents: [],
      source: { link: SOURCE_INFO['bloomington-bids'].url, as_of: '2026-12-06T08:00:00Z' },
    });
  });

  it('filters by agency name, county, city, category, type and keyword', async () => {
    const db = await dbWith(SAMPLE);
    const since = '2026-12-01';
    expect(titles(await callNewBids(db, { since, agency: 'Anoka County' }))).toEqual(['Fleet tires']);
    expect(titles(await callNewBids(db, { since, county_fips: '27053' }))).toEqual(['Street paving 100% project']);
    expect(titles(await callNewBids(db, { since, city: 'bloomington' }))).toEqual(['Street paving 100% project']);
    expect(titles(await callNewBids(db, { since, category: 'streets' }))).toEqual(['Street paving 100% project']);
    expect(titles(await callNewBids(db, { since, type: 'rfp' }))).toEqual(['Fleet tires']);
    expect(titles(await callNewBids(db, { since, keyword: 'snow_plow' }))).toEqual(['Fleet tires']);
    expect(titles(await callNewBids(db, { since, keyword: '100%' }))).toEqual(['Street paving 100% project']);
    expect(titles(await callNewBids(db, { since, keyword: 'snow%plow' }))).toEqual([]);
  });

  it('pages with next_cursor, including bids first seen at the same time', async () => {
    const db = await dbWith([
      { source_record_id: '1', first_seen_at: '2026-12-02T08:00:00Z', title: 'One' },
      { source_record_id: '2', first_seen_at: '2026-12-03T08:00:00Z', title: 'Two' },
      { source_record_id: '3', first_seen_at: '2026-12-03T08:00:00Z', title: 'Three' },
    ]);
    const first = await callNewBids(db, { since: '2026-12-01', limit: 2 });
    expect(titles(first)).toEqual(['Three', 'Two']);
    const cursor = body(first).next_cursor;
    expect(cursor).toBe('2026-12-03T08:00:00Z||2');
    const second = await callNewBids(db, { since: '2026-12-01', limit: 2, cursor });
    expect(titles(second)).toEqual(['One']);
    expect(body(second).next_cursor).toBeNull();
  });

  describe('after a first load, when a whole backlog is first seen at once', () => {
    afterEach(() => vi.useRealTimers());
    const SEEN = '2026-12-07T19:00:00Z';
    const BACKLOG: Bid[] = [
      { source_record_id: 'o1', first_seen_at: SEEN, title: 'Open, due ahead', due_at: '2026-12-20T20:00:00Z', posted_at: '2026-12-01' },
      { source_record_id: 'o2', first_seen_at: SEEN, title: 'Open, past due', due_at: '2026-12-07T20:00:00Z', posted_at: '2026-11-20' },
      { source_record_id: 'u1', first_seen_at: SEEN, title: 'Unknown, no due date', status: 'unknown', posted_at: '2026-12-05T15:00:00Z' },
      { source_record_id: 'c1', first_seen_at: SEEN, title: 'Closed', status: 'closed', posted_at: '2025-08-20' },
      { source_record_id: 'a1', first_seen_at: SEEN, title: 'Awarded', status: 'awarded', posted_at: '2025-07-01' },
      { source_record_id: 'x1', first_seen_at: SEEN, title: 'Cancelled', status: 'cancelled' },
    ];

    it('lists only bids still open for bidding, newest posted first', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-09T12:00:00Z'));
      const result = await callNewBids(await dbWith(BACKLOG), { since: '2026-12-01' });
      expect(titles(result)).toEqual(['Unknown, no due date', 'Open, due ahead']);
      expect(body(result).bids.map((bid) => bid.past_due)).toEqual([false, false]);
    });

    it('lists every bid with include_closed, flagging the past-due one, and pages through them', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-09T12:00:00Z'));
      const db = await dbWith(BACKLOG);
      const first = body(await callNewBids(db, { since: '2026-12-01', include_closed: true, limit: 3 }));
      expect(first.bids.map((bid) => [bid.title, bid.past_due])).toEqual([
        ['Unknown, no due date', false],
        ['Open, due ahead', false],
        ['Open, past due', true],
      ]);
      expect(first.next_cursor).toBe(`${SEEN}|2026-11-20|2`);
      const second = await callNewBids(db, { since: '2026-12-01', include_closed: true, cursor: first.next_cursor });
      expect(titles(second)).toEqual(['Closed', 'Awarded', 'Cancelled']);
    });
  });

  it('refuses a cursor it did not give', async () => {
    const result = await callNewBids(await dbWith([]), { since: '2026-12-01', cursor: 'page 2' });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: 'cursor is not a next_cursor from this tool' }]);
  });

  it('refuses a start that is not a date or UTC time, and a limit over 100', async () => {
    const db = await dbWith([]);
    expect((await callNewBids(db, { since: 'last week' })).isError).toBe(true);
    expect((await callNewBids(db, { since: '2026-12-01T08:00Z' })).isError).toBe(true);
    expect((await callNewBids(db, { since: '2026-12-01', limit: 101 })).isError).toBe(true);
  });

  it('reports a database error as a tool error', async () => {
    const result = await callNewBids(failingDb(new Error('D1 unavailable')), { since: '2026-12-01' });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: 'The database could not answer; try again shortly.' }]);
  });

  it('reports a non-Error rejection as text', async () => {
    const result = await callNewBids(failingDb('down'), { since: '2026-12-01' });
    expect(result.content).toEqual([{ type: 'text', text: 'The database could not answer; try again shortly.' }]);
  });
});

describe('source names', () => {
  it('names every ingested source', () => {
    for (const source of SOURCES) expect(SOURCE_INFO[source.id], source.id).toBeDefined();
  });

  it('refuses a source with no name', () => {
    expect(() => sourceRef('nowhere', null, '2026-12-06T00:00:00Z')).toThrow('no name for source nowhere');
  });
});
