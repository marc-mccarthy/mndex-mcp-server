import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { describe, expect, it, vi } from 'vitest';
import type { Meter } from '../src/billing/metering.js';
import type { Env } from '../src/env.js';
import { createMndexServer } from '../src/server.js';
import { errorResult } from '../src/tools/result.js';
import { VERSION } from '../src/version.js';
import { ANONYMOUS, accessFor, callTool } from './bid-rows.js';
import { createTestDb } from './d1.js';

function envWith(all: () => Promise<unknown>): Env {
  return { DB: { prepare: () => ({ all }) } } as unknown as Env;
}

const NO_SOURCES = async () => ({ results: [] });

async function callStatus(env: Env, meter: Meter = async () => null) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMndexServer(env, accessFor(ANONYMOUS, meter)).connect(serverSide);
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientSide);
  const tools = await client.listTools();
  const result = await client.callTool({ name: 'mndex_status', arguments: {} });
  await client.close();
  return { tools, result };
}

const statusText = (database: string, sources: unknown[] = [], lastLoadAt: string | null = null) => [
  {
    type: 'text',
    text: JSON.stringify({ server: 'mndex-mcp-server', version: VERSION, database, last_load_at: lastLoadAt, sources }),
  },
];

describe('mndex_status', () => {
  it('is listed with the other tools, all read-only but the ones that change the watch list or webhook', async () => {
    const { tools } = await callStatus(envWith(NO_SOURCES));
    const writers = ['mndex_watch_add', 'mndex_watch_remove', 'mndex_alerts', 'mndex_alert_webhook', 'mndex_alert_email'];
    expect(tools.tools.map((tool) => tool.name)).toEqual([
      'mndex_status',
      'mndex_new_bids',
      'mndex_search_bids',
      'mndex_license_changes',
      'mndex_contractor_profile',
      'mndex_property_profile',
      'mndex_new_permits',
      'mndex_lookup_license',
      'mndex_contract_awards_for',
      'mndex_person_records',
      'mndex_inspection_history',
      'mndex_business_profile',
      'mndex_state_contracts',
      'mndex_new_business_licenses',
      'mndex_search_business_licenses',
      'mndex_vendor_payments',
      'mndex_environmental_sites',
      'mndex_rental_licenses',
      'mndex_upcoming_meetings',
      'mndex_bill_hearings',
      'mndex_road_conditions',
      'mndex_road_construction',
      'mndex_school_info',
      'mndex_transit_departures',
      'mndex_impaired_waters',
      'mndex_watch_add',
      'mndex_watch_list',
      'mndex_watch_remove',
      'mndex_alerts',
      'mndex_alert_webhook',
      'mndex_alert_email',
    ]);
    for (const tool of tools.tools) expect(tool.annotations?.readOnlyHint, tool.name).toBe(!writers.includes(tool.name));
  });

  it('reports the version and a database that answers', async () => {
    const { result } = await callStatus(envWith(NO_SOURCES));
    expect(result.isError).toBe(false);
    expect(result.content).toEqual(statusText('ok'));
  });

  it("reports when the last hourly load finished, and each source's freshness, pass, last error and skipped records", async () => {
    const DB = createTestDb();
    await DB.prepare("INSERT INTO ingest_ticks (id, finished_tick_at) VALUES (1, '2026-12-07T10:00:00Z')").run();
    await DB.prepare(
      `INSERT INTO ingest_state (source_id, cursor, next_due_at, last_success_at, last_error, rows_changed, rows_skipped, last_warning,
         in_pass)
       VALUES ('dli-licenses', '{}', '2026-12-07T10:00:00Z', '2026-12-06T10:00:00Z', 'HTTP 503', 12, 2, '2 skipped; the first: x', 1)`,
    ).run();
    const { result } = await callStatus({ DB } as Env);
    expect(result.isError).toBe(false);
    expect(result.content).toEqual(
      statusText(
        'ok',
        [
          {
            source_id: 'dli-licenses',
            last_success_at: '2026-12-06T10:00:00Z',
            in_pass: true,
            next_due_at: '2026-12-07T10:00:00Z',
            last_error: 'HTTP 503',
            rows_changed: 12,
            rows_skipped: 2,
            last_warning: '2 skipped; the first: x',
          },
        ],
        '2026-12-07T10:00:00Z',
      ),
    );
  });

  it('reports a database error as a tool error, without its text', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = await callStatus(
      envWith(async () => {
        throw new Error('D1 unavailable');
      }),
    );
    expect(result.isError).toBe(true);
    expect(result.content).toEqual(statusText('error'));
    expect(log).toHaveBeenCalledWith('[mndex] mndex_status failed: D1 unavailable');
    log.mockRestore();
  });

  it('logs a non-Error rejection as text', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = await callStatus(envWith(() => Promise.reject('down')));
    expect(result.content).toEqual(statusText('error'));
    expect(log).toHaveBeenCalledWith('[mndex] mndex_status failed: down');
    log.mockRestore();
  });

  it('is never metered', async () => {
    const meter = vi.fn(async () => errorResult('Daily limit reached'));
    const { result } = await callStatus(envWith(NO_SOURCES), meter);
    expect(result.isError).toBe(false);
    expect(meter).not.toHaveBeenCalled();
  });
});

describe('metering', () => {
  const noQueries = {
    prepare: () => {
      throw new Error('queried the database');
    },
  } as unknown as D1Database;

  it('refuses a read tool over the limit before any query runs', async () => {
    const meter = vi.fn(async () => errorResult('Daily limit reached'));
    const result = await callTool(noQueries, 'mndex_new_bids', { since: '2026-12-01' }, meter);
    expect(result).toMatchObject({ isError: true, content: [{ type: 'text', text: 'Daily limit reached' }] });
    expect(meter).toHaveBeenCalledOnce();
  });

  it('answers a generic error when the meter cannot reach the database', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const meter = vi.fn(() => Promise.reject(new Error('D1_ERROR: no such table: usage')));
    const result = await callTool(noQueries, 'mndex_new_bids', { since: '2026-12-01' }, meter);
    expect(result).toMatchObject({ isError: true, content: [{ type: 'text', text: 'The database could not answer; try again shortly.' }] });
    expect(log).toHaveBeenCalledWith('[mndex] metering failed: D1_ERROR: no such table: usage');
    log.mockRestore();
  });

  it('runs the tool when the meter allows it', async () => {
    const meter = vi.fn(async () => null);
    const result = await callTool(createTestDb(), 'mndex_lookup_license', { name: 'Acme' }, meter);
    expect(result.isError).toBeFalsy();
    expect(meter).toHaveBeenCalledOnce();
  });
});
