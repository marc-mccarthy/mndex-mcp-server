import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  hashKey,
  localConfig,
  NEVER_DUE,
  SMOKE_LICENSE,
  SMOKE_PERMIT,
  SMOKE_PERMIT_SOURCE,
  seedSql,
  sourceIds,
} from '../scripts/local-smoke.mjs';
import { INGEST_RUNNER } from '../scripts/wrangler.mjs';
import { hashApiKey } from '../src/billing/keys.js';
import { type Caller, meterCall, resolveCaller } from '../src/billing/metering.js';
import type { Env } from '../src/env.js';
import { runIngest, SOURCES } from '../src/ingest/scheduler.js';
import { alerts } from '../src/tools/alerts.js';
import { watchAdd } from '../src/tools/watch.js';
import { accessFor } from './bid-rows.js';
import { createTestDb } from './d1.js';

const SOURCES_TS = readFileSync(new URL('../src/tools/sources.ts', import.meta.url), 'utf8');
const PRO_KEY = 'mndex_smokepro';
const FREE_KEY = 'mndex_smokefree';
const HOUR_MS = 60 * 60 * 1000;

async function seededEnv(now: Date): Promise<Env> {
  const DB = createTestDb();
  const permitAt = new Date(now.getTime() + HOUR_MS).toISOString().replace(/\.\d{3}Z$/, 'Z');
  await DB.exec(seedSql({ sources: sourceIds(SOURCES_TS), proKey: PRO_KEY, freeKey: FREE_KEY, now, permitAt }));
  return { DB, SOURCE_REQUEST_DELAY_MS: '0', SOURCE_USER_AGENT: 'test' } as Env;
}

async function callerFor(env: Env, key: string): Promise<Caller> {
  const url = new URL('http://localhost/mcp');
  const caller = await resolveCaller(env.DB, new Request(url, { headers: { Authorization: `Bearer ${key}` } }), url);
  if (caller instanceof Response) throw new Error(`key refused: ${caller.status}`);
  return caller;
}

describe('localConfig', () => {
  it('is local only: no account, placeholder database and KV ids and the repo migrations', () => {
    const config = localConfig('/repo');
    expect(config).not.toHaveProperty('account_id');
    expect(config).not.toHaveProperty('routes');
    expect(config.main).toBe('/repo/src/worker.ts');
    expect(config.d1_databases).toEqual([
      { binding: 'DB', database_name: 'mndex-local', database_id: 'local', migrations_dir: '/repo/migrations' },
    ]);
    expect(config.kv_namespaces).toEqual([{ binding: 'OAUTH_KV', id: 'local' }]);
    expect(config.compatibility_flags).toEqual(['nodejs_compat', 'global_fetch_strictly_public']);
  });

  it('binds the ingest Durable Object as production does, so a local tick runs through it', () => {
    expect(localConfig('/repo')).toMatchObject(INGEST_RUNNER);
    expect(localConfig('/repo').vars).toHaveProperty('INGEST_JURISDICTION', 'none');
  });

  it('points at the repo by default', () => {
    expect(isAbsolute(localConfig().main as string)).toBe(true);
  });
});

describe('sourceIds', () => {
  it('lists every ingested source and the smoke permit source', () => {
    const ids = sourceIds(SOURCES_TS);
    expect(ids).toEqual(expect.arrayContaining([...SOURCES.map((source) => source.id), SMOKE_PERMIT_SOURCE]));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('refuses a file without SOURCE_INFO', () => {
    expect(() => sourceIds('export const OTHER = {};')).toThrow('SOURCE_INFO not found');
  });
});

describe('seedSql', () => {
  it('hashes keys the way the Worker does', async () => {
    expect(hashKey(PRO_KEY)).toBe(await hashApiKey(PRO_KEY));
  });

  it('quotes single quotes in values', async () => {
    const DB = createTestDb();
    const permitAt = "2026-12-07T13:00:00Z'";
    await DB.exec(seedSql({ sources: ["it's"], proKey: PRO_KEY, freeKey: FREE_KEY, now: new Date(), permitAt }));
    expect(await DB.prepare('SELECT source_id FROM ingest_state').first('source_id')).toBe("it's");
  });

  it('makes a tick fetch no source, only its own location, and record it finished', async () => {
    const now = new Date();
    const env = await seededEnv(now);
    const noFetch = vi.fn(async (_url: string) => {
      throw new Error('no network in tests');
    });
    await runIngest(env, new Date(now.getTime() + 2 * HOUR_MS), SOURCES, noFetch);
    expect(noFetch.mock.calls.map(([url]) => url)).toEqual(['https://www.cloudflare.com/cdn-cgi/trace']);
    const { results } = await env.DB.prepare('SELECT DISTINCT next_due_at, last_success_at FROM ingest_state').all();
    expect(results).toEqual([{ next_due_at: NEVER_DUE, last_success_at: null }]);
    expect(await env.DB.prepare('SELECT count(*) AS n FROM ingest_ticks').first('n')).toBe(1);
  });

  it('puts the Free key over its daily limit', async () => {
    const now = new Date();
    const env = await seededEnv(now);
    const caller = await callerFor(env, FREE_KEY);
    expect(caller.plan.id).toBe('free');
    const refused = await meterCall(env.DB, caller, now, 'https://mndex.example/');
    expect(refused?.isError).toBe(true);
  });

  it('gives the Pro key a watch item that alerts on the seeded permit after a tick', async () => {
    const now = new Date();
    const env = await seededEnv(now);
    const access = accessFor(await callerFor(env, PRO_KEY));
    expect((await watchAdd(env.DB, access, { kind: 'license_number', value: SMOKE_LICENSE })).isError).toBeFalsy();
    await runIngest(env, new Date(now.getTime() + 2 * HOUR_MS), SOURCES, async () => {
      throw new Error('no network in tests');
    });
    const result = await alerts(env.DB, access, {});
    const body = JSON.parse((result.content[0] as { text: string }).text);
    expect(body.alerts.flatMap((item: { changes: { permit_number: string }[] }) => item.changes.map((c) => c.permit_number))).toEqual([
      SMOKE_PERMIT,
    ]);
  });
});
