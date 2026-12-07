import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import type { Env } from '../src/env.js';
import { SOURCES } from '../src/ingest/scheduler.js';
import { createMndexServer } from '../src/server.js';
import { SOURCE_INFO, sourceRef } from '../src/tools/sources.js';
import { createTestDb } from './d1.js';

interface Bid {
  source_id?: string;
  source_record_id: string;
  first_seen_at: string;
  title: string;
  agency_id?: string | null;
  description?: string | null;
  solicitation_type?: string | null;
  category?: string | null;
  city_name?: string | null;
  county_fips?: string | null;
  estimate_cents?: number | null;
  detail_url?: string | null;
  documents?: string | null;
  source_as_of?: string | null;
  removed_at?: string | null;
}

async function dbWith(bids: Bid[]): Promise<D1Database> {
  const db = createTestDb();
  for (const bid of bids) {
    await db
      .prepare(
        `INSERT INTO opportunities (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at,
           removed_at, agency_id, title, description, solicitation_type, category, status, city_name, county_fips, estimate_cents,
           detail_url, documents)
         VALUES (?, ?, '2026-12-06T08:00:00Z', ?, 'hash', ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?)`,
      )
      .bind(
        bid.source_id ?? 'bloomington-bids',
        bid.source_record_id,
        bid.source_as_of ?? null,
        bid.first_seen_at,
        bid.first_seen_at,
        bid.removed_at ?? null,
        bid.agency_id ?? null,
        bid.title,
        bid.description ?? null,
        bid.solicitation_type ?? null,
        bid.category ?? null,
        bid.city_name ?? null,
        bid.county_fips ?? null,
        bid.estimate_cents ?? null,
        bid.detail_url ?? null,
        bid.documents ?? null,
      )
      .run();
  }
  return db;
}

async function callNewBids(DB: D1Database, args: Record<string, unknown>) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMndexServer({ DB } as Env).connect(serverSide);
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientSide);
  const result = await client.callTool({ name: 'mndex_new_bids', arguments: args });
  await client.close();
  return result;
}

function body(result: Awaited<ReturnType<typeof callNewBids>>) {
  const [content] = result.content as { type: string; text: string }[];
  return JSON.parse(content.text) as { bids: Record<string, unknown>[]; next_cursor: string | null };
}

const titles = (result: Awaited<ReturnType<typeof callNewBids>>) => body(result).bids.map((bid) => bid.title);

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
    expect(cursor).toBe('2026-12-03T08:00:00Z|2');
    const second = await callNewBids(db, { since: '2026-12-01', limit: 2, cursor });
    expect(titles(second)).toEqual(['One']);
    expect(body(second).next_cursor).toBeNull();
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
    const DB = {
      prepare: () => ({
        bind: () => ({
          all: () => Promise.reject(new Error('D1 unavailable')),
        }),
      }),
    } as unknown as D1Database;
    const result = await callNewBids(DB, { since: '2026-12-01' });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: 'new_bids failed: D1 unavailable' }]);
  });

  it('reports a non-Error rejection as text', async () => {
    const DB = { prepare: () => ({ bind: () => ({ all: () => Promise.reject('down') }) }) } as unknown as D1Database;
    const result = await callNewBids(DB, { since: '2026-12-01' });
    expect(result.content).toEqual([{ type: 'text', text: 'new_bids failed: down' }]);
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
