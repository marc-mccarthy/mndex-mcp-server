import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import type { Access, Caller, Meter } from '../src/billing/metering.js';
import { PLANS } from '../src/billing/plans.js';
import type { Env } from '../src/env.js';
import { createMndexServer } from '../src/server.js';
import { createTestDb } from './d1.js';

export interface Bid {
  source_id?: string;
  source_record_id: string;
  first_seen_at: string;
  title: string;
  status?: string;
  agency_id?: string | null;
  description?: string | null;
  solicitation_type?: string | null;
  category?: string | null;
  agency_number?: string | null;
  questcdn_id?: string | null;
  state_project_number?: string | null;
  posted_at?: string | null;
  due_at?: string | null;
  due_text?: string | null;
  city_name?: string | null;
  county_fips?: string | null;
  estimate_cents?: number | null;
  detail_url?: string | null;
  documents?: string | null;
  source_as_of?: string | null;
  removed_at?: string | null;
}

const COLUMNS = [
  'source_id',
  'source_record_id',
  'fetched_at',
  'source_as_of',
  'content_hash',
  'first_seen_at',
  'changed_at',
  'removed_at',
  'agency_id',
  'title',
  'description',
  'solicitation_type',
  'category',
  'agency_number',
  'questcdn_id',
  'state_project_number',
  'status',
  'posted_at',
  'due_at',
  'due_text',
  'city_name',
  'county_fips',
  'estimate_cents',
  'detail_url',
  'documents',
];

export async function dbWithBids(bids: Bid[]): Promise<D1Database> {
  const db = createTestDb();
  const sql = `INSERT INTO opportunities (${COLUMNS.join(', ')}) VALUES (${COLUMNS.map(() => '?').join(', ')})`;
  for (const bid of bids) {
    const row: Record<string, unknown> = {
      source_id: 'bloomington-bids',
      fetched_at: '2026-12-06T08:00:00Z',
      content_hash: 'hash',
      changed_at: bid.first_seen_at,
      status: 'open',
      ...bid,
    };
    await db
      .prepare(sql)
      .bind(...COLUMNS.map((column) => row[column] ?? null))
      .run();
  }
  return db;
}

export const ANONYMOUS: Caller = { subject: 'ip:test', customerId: null, plan: PLANS.free };
export const UPGRADE_URL = 'https://mndex.example/';

export const accessFor = (caller: Caller = ANONYMOUS, meter: Meter = async () => null): Access => ({
  caller,
  meter,
  upgradeUrl: UPGRADE_URL,
});

export async function callTool(
  DB: D1Database,
  name: string,
  args: Record<string, unknown>,
  meter: Meter = async () => null,
  caller: Caller = ANONYMOUS,
  env: Partial<Env> = {},
) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMndexServer({ ...env, DB } as Env, accessFor(caller, meter)).connect(serverSide);
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientSide);
  const result = await client.callTool({ name, arguments: args });
  await client.close();
  return result;
}

export type ToolResult = Awaited<ReturnType<typeof callTool>>;

export function bidsBody(result: ToolResult) {
  const [content] = result.content as { type: string; text: string }[];
  return JSON.parse(content.text) as { bids: Record<string, unknown>[]; next_cursor: string | null };
}

export const titles = (result: ToolResult) => bidsBody(result).bids.map((bid) => bid.title);

export function failingDb(reason: unknown): D1Database {
  return { prepare: () => ({ bind: () => ({ all: () => Promise.reject(reason) }) }) } as unknown as D1Database;
}
