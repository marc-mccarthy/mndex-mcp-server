import { afterEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import type { Env } from '../src/env.js';
import { logTickLocation, runIngest, SOURCES } from '../src/ingest/scheduler.js';
import { BadRecord, readEach, readOne, readOneAsync, readOrRetry } from '../src/ingest/skips.js';
import { type Budget, hasBudget, type IngestContext, type IngestResult, type IngestSource } from '../src/ingest/source.js';
import { createOverloadableDb, createTestDb, D1_OVERLOAD } from './d1.js';

const NOW = new Date('2026-12-06T15:00:00Z');
const MINUTE_MS = 60 * 1000;
const noFetch = vi.fn(async () => {
  throw new Error('no network in tests');
});

function source(id: string, run: (context: IngestContext) => Promise<IngestResult>, intervalHours = 24): IngestSource {
  return { id, intervalHours, run: vi.fn(run) };
}

// What a tick logged, without the D1 overload retries (tests/ingest-d1-retry.test.ts checks those).
function failures(log: MockInstance<typeof console.error>): unknown[] {
  return log.mock.calls.map(([line]) => line).filter((line) => !String(line).startsWith('[mndex] D1 is overloaded;'));
}

async function state(env: Env) {
  const { results } = await env.DB.prepare('SELECT * FROM ingest_state ORDER BY source_id').all();
  return results;
}

// A test D1 that counts each query (a statement call or a batch) and moves the fake clock on by msEach for each one.
function createCountingDb(msEach: number) {
  const db = createTestDb();
  const counter = { queries: 0 };
  const query = () => {
    counter.queries += 1;
    vi.setSystemTime(Date.now() + msEach);
  };
  const counted = (statement: D1PreparedStatement): D1PreparedStatement =>
    new Proxy(statement, {
      get(target, key) {
        if (key === 'bind') return (...values: unknown[]) => counted(target.bind(...values));
        const value = Reflect.get(target, key);
        if (typeof value !== 'function') return value;
        if (key === 'execute') return value.bind(target);
        return (...args: unknown[]) => {
          query();
          return value.apply(target, args);
        };
      },
    });
  const counting = {
    prepare: (sql: string) => counted(db.prepare(sql)),
    batch: (statements: D1PreparedStatement[]) => {
      query();
      return db.batch(statements);
    },
    exec: (sql: string) => db.exec(sql),
  } as unknown as D1Database;
  return { db: counting, counter };
}

// Stored rows the normalization backfill still has to redo: every one changes, so each page of 2,000 costs 6 queries.
async function backlog(db: D1Database, rows: number) {
  await db.exec(`UPDATE normalize_state SET finished_at = NULL, step = 0, after_id = 0;
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${rows})
    INSERT INTO people_index (name, name_norm, entity_kind, role, record_table, record_id, source_id, first_seen_at)
      SELECT 'The Name ' || i, 'OLD', 'unknown', 'permit_contractor', 'permits', i, 'blaine-permits', 'x' FROM n`);
}

// A source that keeps querying until its budget says stop, as a first full load does.
const greedy = () =>
  source('greedy', async (context) => {
    while (hasBudget(context.budget)) {
      await context.db.prepare('SELECT 1').first();
      context.budget.queriesLeft -= 1;
    }
    return { done: false, cursor: 'more', rowsChanged: 0 };
  });

async function backfillState(db: D1Database) {
  return db.prepare('SELECT step, after_id, finished_at FROM normalize_state').first();
}

describe('logTickLocation', () => {
  it('logs the Cloudflare data center the tick runs in, without the egress country', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await logTickLocation(async () => new Response('fl=1\nh=www.cloudflare.com\ncolo=ORD\nloc=US\n'));
    expect(log).toHaveBeenCalledWith('[mndex] ingest tick running in ORD');
    await logTickLocation(async () => new Response('nothing useful'));
    expect(log).toHaveBeenCalledWith('[mndex] ingest tick running in unknown');
    await logTickLocation(noFetch);
    expect(log).toHaveBeenCalledWith('[mndex] ingest tick location unknown: no network in tests');
    log.mockRestore();
  });
});

describe('runIngest', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('registers every stored source', () => {
    expect(SOURCES.map((s) => s.id)).toEqual([
      'dli-licenses',
      'metrogis-parcels',
      'open-parcels',
      'connex',
      'minneapolis-permits',
      'saint-paul-permits-open-data',
      'saint-paul-permits',
      'rochester-permits',
      'washington-county-bids',
      'maple-grove-bids',
      'anoka-county-bids',
      'bloomington-bids',
      'hennepin-supplier-portal',
      'mndot-lettings',
      'logis-epermits',
      'blaine-permits',
      'brooklyn-park-permits',
      'st-cloud-permits',
      'state-register',
      'minneapolis-food-inspections',
      'hennepin-septic',
      'bloomington-permits',
      'burnsville-permits',
      'moorhead-permits',
      'ramsey-county-opportunities',
      'dakota-county-bids',
      'rochester-bids',
      'brooklyn-park-bids',
      'lakeville-bids',
      'blaine-bids',
      'st-cloud-bids',
      'apple-valley-bids',
      'coon-rapids-bids',
      'eagan-bids',
      'burnsville-bids',
      'minnetonka-bids',
      'st-louis-park-bids',
      'moorhead-bids',
      'spps-bids',
      'shakopee-bids',
      'shakopee-permits',
      'cottage-grove-permits',
      'maplewood-permits',
      'roseville-permits',
      'mmb-transparency',
      'minneapolis-licenses',
      'saint-paul-licenses',
      'mpca-wimn',
      'shakopee-licenses',
      'cottage-grove-licenses',
      'maplewood-licenses',
      'roseville-licenses',
      'rochester-licenses',
      'mngeo-health-facilities',
      'leg-schedule',
      'civicplus-agendas',
      'legistar-meetings',
      'saint-paul-bids',
    ]);
    expect(SOURCES.filter((s) => s.retriesSkippedReports).map((s) => s.id)).toEqual([
      'rochester-permits',
      'bloomington-permits',
      'burnsville-permits',
      'moorhead-permits',
    ]);
  });

  it('builds the paced fetch from env when none is given', async () => {
    const env = { DB: createTestDb(), SOURCE_REQUEST_DELAY_MS: '0', SOURCE_USER_AGENT: '' } as Env;
    await expect(runIngest(env, NOW, [])).rejects.toThrow('SOURCE_USER_AGENT is empty');
  });

  it('runs a new source, records success and schedules it by its interval', async () => {
    const env = { DB: createTestDb() } as Env;
    await env.DB.prepare(
      "INSERT INTO live_cache VALUES ('old', '{}', '2026-12-06T14:00:00Z'), ('new', '{}', '2026-12-06T16:00:00Z')",
    ).run();
    const daily = source('daily', async (context) => {
      expect(context).toMatchObject({ now: '2026-12-06T15:00:00Z', cursor: null, firstLoad: true });
      return { done: true, cursor: '{"etags":{}}', rowsChanged: 7 };
    });
    await runIngest(env, NOW, [daily], noFetch);
    expect(await state(env)).toEqual([
      {
        source_id: 'daily',
        cursor: '{"etags":{}}',
        next_due_at: '2026-12-07T15:00:00Z',
        last_success_at: '2026-12-06T15:00:00Z',
        last_error: null,
        rows_changed: 7,
        rows_skipped: 0,
        last_warning: null,
        in_pass: 0,
      },
    ]);
    const { results } = await env.DB.prepare('SELECT key FROM live_cache').all();
    expect(results).toEqual([{ key: 'new' }]);
  });

  it('skips sources not yet due, runs due ones oldest first, and keeps an unfinished one due from this tick', async () => {
    const env = { DB: createTestDb() } as Env;
    await env.DB.prepare(
      `INSERT INTO ingest_state (source_id, cursor, next_due_at, last_success_at) VALUES
       ('later', NULL, '2026-12-07T00:00:00Z', '2026-12-06T00:00:00Z'),
       ('newer', NULL, '2026-12-06T12:00:00Z', '2026-12-05T12:00:00Z'),
       ('older', 'c1', '2026-12-05T00:00:00Z', '2026-12-04T00:00:00Z')`,
    ).run();
    const order: string[] = [];
    const record = (id: string, result: IngestResult) =>
      source(id, async (context) => {
        order.push(`${id}:${context.cursor}:${context.firstLoad}`);
        return result;
      });
    const later = record('later', { done: true, cursor: null, rowsChanged: 0 });
    await runIngest(
      env,
      NOW,
      [
        later,
        record('newer', { done: true, cursor: null, rowsChanged: 1 }),
        record('older', { done: false, cursor: 'c2', rowsChanged: 3 }),
      ],
      noFetch,
    );
    expect(order).toEqual(['older:c1:false', 'newer:null:false']);
    expect(later.run).not.toHaveBeenCalled();
    expect((await state(env)).find((row) => row.source_id === 'older')).toEqual({
      source_id: 'older',
      cursor: 'c2',
      next_due_at: '2026-12-06T15:00:00Z',
      last_success_at: '2026-12-04T00:00:00Z',
      last_error: null,
      rows_changed: 3,
      rows_skipped: 0,
      last_warning: null,
      in_pass: 1,
    });
  });

  // Production, 2026-12-09: first loads paused since midnight held every tick, so sources failed at noon never retried.
  it('runs retries and refreshes before unfinished loads, and unfinished loads least recently run first', async () => {
    const env = { DB: createTestDb() } as Env;
    await env.DB.prepare(
      `INSERT INTO ingest_state (source_id, cursor, next_due_at, last_error, in_pass) VALUES
       ('parcels', 'p', '2026-12-06T00:00:00Z', NULL, 1),
       ('permits', 'q', '2026-12-06T01:00:00Z', NULL, 1),
       ('failed', NULL, '2026-12-06T12:00:00Z', 'HTTP 522', 0)`,
    ).run();
    const order: string[] = [];
    const ran = (id: string) =>
      source(id, async (context) => {
        order.push(id);
        context.budget.queriesLeft = 0;
        return { done: false, cursor: 'more', rowsChanged: 0 };
      });
    const sources = [ran('parcels'), ran('permits'), ran('failed')];
    await runIngest(env, NOW, sources, noFetch);
    await runIngest(env, new Date('2026-12-06T16:00:00Z'), sources, noFetch);
    await runIngest(env, new Date('2026-12-06T17:00:00Z'), sources, noFetch);
    expect(order).toEqual(['failed', 'parcels', 'permits']);
  });

  it('keeps a new unfinished source due now', async () => {
    const env = { DB: createTestDb() } as Env;
    await runIngest(env, NOW, [source('big', async () => ({ done: false, cursor: 'c', rowsChanged: 0 }))], noFetch);
    expect(await state(env)).toMatchObject([{ source_id: 'big', cursor: 'c', next_due_at: '2026-12-06T15:00:00Z', last_success_at: null }]);
  });

  it('records a failure, keeps the cursor, waits before retrying and goes on to the next source', async () => {
    const env = { DB: createTestDb() } as Env;
    await env.DB.prepare("INSERT INTO ingest_state (source_id, cursor, next_due_at) VALUES ('bad', 'keep', '2026-12-06T00:00:00Z')").run();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const good = source('good', async () => ({ done: true, cursor: null, rowsChanged: 0 }));
    await runIngest(
      env,
      NOW,
      [
        source('bad', async () => {
          throw new Error('HTTP 503');
        }),
        source('worse', () => Promise.reject('down')),
        source('hourly', () => Promise.reject('down'), 1),
        good,
      ],
      noFetch,
    );
    expect(log).toHaveBeenCalledWith('[mndex] ingest bad failed: HTTP 503');
    log.mockRestore();
    const rows = await state(env);
    expect(rows.find((row) => row.source_id === 'bad')).toMatchObject({
      cursor: 'keep',
      last_error: 'HTTP 503',
      next_due_at: '2026-12-06T21:00:00Z',
    });
    expect(rows.find((row) => row.source_id === 'worse')).toMatchObject({
      cursor: null,
      last_error: 'down',
      next_due_at: '2026-12-06T21:00:00Z',
    });
    expect(rows.find((row) => row.source_id === 'hourly')).toMatchObject({ next_due_at: '2026-12-06T16:00:00Z' });
    expect(good.run).toHaveBeenCalled();
  });

  it('saves how many records a run skipped with the first reason, and clears them on a clean run', async () => {
    const env = { DB: createTestDb() } as Env;
    const reason = `x: ${'a long reason '.repeat(20)}`;
    const skipping = source('skipping', async (context) => {
      readEach(context, [1, 2, 3, 4, 5], (n) => {
        if (n > 3) throw new BadRecord(n === 4 ? reason : 'x: second');
        return n;
      });
      return { done: true, cursor: null, rowsChanged: 3 };
    });
    await runIngest(env, NOW, [skipping], noFetch);
    const [saved] = await state(env);
    expect(saved).toMatchObject({ last_error: null, rows_changed: 3, rows_skipped: 2 });
    expect(saved.last_warning).toBe(`2 skipped; the first: ${reason.slice(0, 199)}…`);

    const clean = source('skipping', async () => ({ done: true, cursor: null, rowsChanged: 0 }));
    await runIngest(env, new Date('2026-12-08T15:00:00Z'), [clean], noFetch);
    expect(await state(env)).toMatchObject([{ rows_skipped: 0, last_warning: null }]);
  });

  it('adds up skips over the ticks of one pass, and keeps the finished pass totals until the next pass starts', async () => {
    const env = { DB: createTestDb() } as Env;
    const ticks: [boolean | 'fail', string[]][] = [
      [false, []],
      [false, ['x: first']],
      ['fail', []],
      [true, ['x: second', 'x: third']],
      [true, []],
    ];
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const passing = source('passing', async (context) => {
      const [done, reasons] = ticks.shift() as [boolean | 'fail', string[]];
      if (done === 'fail') throw new Error('x: down');
      readEach(context, [...reasons, 'a', 'b', 'c', 'd'], (record) => {
        if (record.startsWith('x: ')) throw new BadRecord(record);
        return record;
      });
      return { done, cursor: done ? null : 'more', rowsChanged: 0 };
    });
    const at = (iso: string) => runIngest(env, new Date(iso), [passing], noFetch);
    const saved = async () => (await state(env))[0];

    await at('2026-12-06T15:00:00Z');
    expect(await saved()).toMatchObject({ rows_skipped: 0, last_warning: null });
    await at('2026-12-06T16:00:00Z');
    expect(await saved()).toMatchObject({ rows_skipped: 1, last_warning: '1 skipped; the first: x: first', in_pass: 1 });
    await at('2026-12-06T17:00:00Z');
    expect(await saved()).toMatchObject({ last_error: 'x: down', rows_skipped: 1, in_pass: 1 });
    await at('2026-12-06T23:00:00Z');
    expect(await saved()).toMatchObject({ cursor: null, rows_skipped: 3, last_warning: '3 skipped; the first: x: first', in_pass: 0 });
    await at('2026-12-07T00:00:00Z');
    expect(passing.run).toHaveBeenCalledTimes(4);
    expect(await saved()).toMatchObject({ rows_skipped: 3, last_warning: '3 skipped; the first: x: first' });
    await at('2026-12-07T23:00:00Z');
    expect(await saved()).toMatchObject({ rows_skipped: 0, last_warning: null, in_pass: 0 });
    log.mockRestore();
  });

  it('fails a run that could not read more than half of the records it looked at, keeping the cursor', async () => {
    const env = { DB: createTestDb() } as Env;
    await env.DB.prepare(
      "INSERT INTO ingest_state (source_id, cursor, next_due_at) VALUES ('files', 'keep', '2026-12-06T00:00:00Z')",
    ).run();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const files = source('files', async (context) => {
      await readOneAsync(context, async () => 'read');
      for (const name of ['b', 'c']) {
        await readOneAsync(context, async () => {
          throw new BadRecord(`files: ${name} has an unknown layout`);
        });
      }
      return { done: true, cursor: 'moved', rowsChanged: 1 };
    });
    await runIngest(env, NOW, [files], noFetch);
    log.mockRestore();
    expect(await state(env)).toMatchObject([
      {
        cursor: 'keep',
        last_error: '2 of 3 records could not be read, more than half; the first: files: b has an unknown layout',
        next_due_at: '2026-12-06T21:00:00Z',
      },
    ]);
  });

  it('saves the cursor and pass totals of a source that retries skipped reports when too many were skipped', async () => {
    const env = { DB: createTestDb() } as Env;
    await env.DB.prepare(
      `INSERT INTO ingest_state (source_id, cursor, next_due_at, in_pass, rows_skipped, last_warning)
       VALUES ('files', '{"loaded":[]}', '2026-12-06T00:00:00Z', 1, 2, '2 skipped; the first: files: old')`,
    ).run();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const runs: (string | null)[] = [];
    const files: IngestSource = {
      ...source('files', async (context) => {
        runs.push(context.cursor);
        const cursor: { loaded: string[]; skipped?: string[] } = JSON.parse(context.cursor as string);
        await readOrRetry(context, cursor, 'bad.xlsx', async () => {
          throw new BadRecord('files: bad.xlsx has an unknown layout');
        });
        return { done: true, cursor: JSON.stringify(cursor), rowsChanged: 0 };
      }),
      retriesSkippedReports: true,
    };
    await runIngest(env, NOW, [files], noFetch);
    expect(await state(env)).toMatchObject([
      {
        cursor: '{"loaded":[],"skipped":["bad.xlsx"]}',
        last_error: expect.stringContaining('1 of 1 records could not be read'),
        in_pass: 0,
        rows_skipped: 3,
        last_warning: '3 skipped; the first: files: old',
      },
    ]);
    await runIngest(env, new Date('2026-12-06T22:00:00Z'), [files], noFetch);
    log.mockRestore();
    expect(runs).toEqual(['{"loaded":[]}', '{"loaded":[],"skipped":["bad.xlsx"]}']);
    expect(await state(env)).toMatchObject([{ last_error: null, rows_skipped: 1, last_warning: expect.stringContaining('bad.xlsx') }]);
  });

  // Production, 2026-12-09: blaine-permits read 2026-08-27 to 2026-12-07, failed on 12-08 and kept its 08-27 cursor.
  it('saves the last checkpoint of a run that fails, as an unfinished pass, and the cursor before it otherwise', async () => {
    const env = { DB: createTestDb() } as Env;
    await env.DB.prepare("INSERT INTO ingest_state (source_id, cursor, next_due_at) VALUES ('kept', 'old', '2026-12-06T00:00:00Z')").run();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failsAfter = (id: string, checkpoints: string[]) =>
      source(id, async (context) => {
        for (const cursor of checkpoints) context.checkpoint?.(cursor);
        throw new Error('HTTP 503');
      });
    await runIngest(env, NOW, [failsAfter('first', ['{"day":"a"}', '{"day":"b"}']), failsAfter('kept', [])], noFetch);
    log.mockRestore();
    expect(await state(env)).toMatchObject([
      {
        source_id: 'first',
        cursor: '{"day":"b"}',
        in_pass: 1,
        last_error: 'HTTP 503',
        last_success_at: null,
        next_due_at: '2026-12-06T21:00:00Z',
      },
      { source_id: 'kept', cursor: 'old', in_pass: 0, last_error: 'HTTP 503' },
    ]);
  });

  it('keeps the cursor a too-many-skips run returns over its last checkpoint', async () => {
    const env = { DB: createTestDb() } as Env;
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const files: IngestSource = {
      ...source('files', async (context) => {
        context.checkpoint?.('early');
        await readOrRetry(context, {}, 'bad.xlsx', async () => {
          throw new BadRecord('files: bad.xlsx has an unknown layout');
        });
        return { done: false, cursor: 'more', rowsChanged: 0 };
      }),
      retriesSkippedReports: true,
    };
    await runIngest(env, NOW, [files], noFetch);
    log.mockRestore();
    expect(await state(env)).toMatchObject([{ cursor: 'more', in_pass: 1 }]);
  });

  it('keeps the cursor before a run that checkpointed past records it skipped and failed for too many skips', async () => {
    const env = { DB: createTestDb() } as Env;
    await env.DB.prepare("INSERT INTO ingest_state (source_id, cursor, next_due_at) VALUES ('rows', 'old', '2026-12-06T00:00:00Z')").run();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const rows = source('rows', async (context) => {
      readOne(context, () => {
        throw new BadRecord('rows: unreadable');
      });
      context.checkpoint?.('past the skipped row');
      return { done: true, cursor: null, rowsChanged: 0 };
    });
    await runIngest(env, NOW, [rows], noFetch);
    log.mockRestore();
    expect(await state(env)).toMatchObject([{ cursor: 'old', in_pass: 0, last_error: expect.stringContaining('could not be read') }]);
  });

  it('keeps the pass open when a retrying source fails for too many skips before its pass is done', async () => {
    const env = { DB: createTestDb() } as Env;
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const files: IngestSource = {
      ...source('files', async (context) => {
        await readOrRetry(context, {}, 'bad.xlsx', async () => {
          throw new BadRecord('files: bad.xlsx has an unknown layout');
        });
        return { done: false, cursor: 'more', rowsChanged: 0 };
      }),
      retriesSkippedReports: true,
    };
    await runIngest(env, NOW, [files], noFetch);
    log.mockRestore();
    expect(await state(env)).toMatchObject([{ cursor: 'more', in_pass: 1, rows_skipped: 1 }]);
  });

  it('deletes usage counts older than 2 days and counts the deletes in the budget', async () => {
    const env = { DB: createTestDb() } as Env;
    await env.DB.prepare(
      "INSERT INTO usage (subject, day, calls) VALUES ('ip:a', '2026-12-03', 1), ('ip:a', '2026-12-04', 2), ('ip:a', '2026-12-05', 3), ('ip:a', '2026-12-06', 4)",
    ).run();
    let queriesLeft = 0;
    await runIngest(
      env,
      NOW,
      [
        source('only', async (context) => {
          queriesLeft = context.budget.queriesLeft;
          return { done: true, cursor: null, rowsChanged: 0 };
        }),
      ],
      noFetch,
    );
    const { results } = await env.DB.prepare('SELECT day FROM usage ORDER BY day').all();
    expect(results).toEqual([{ day: '2026-12-04' }, { day: '2026-12-05' }, { day: '2026-12-06' }]);
    expect(queriesLeft).toBe(850 - 5);
  });

  it('stops starting sources once the tick budget is spent', async () => {
    const env = { DB: createTestDb() } as Env;
    const second = source('second', async () => ({ done: true, cursor: null, rowsChanged: 0 }));
    await runIngest(
      env,
      NOW,
      [
        source('first', async (context) => {
          context.budget.queriesLeft = 1;
          return { done: false, cursor: 'c', rowsChanged: 0 };
        }),
        second,
      ],
      noFetch,
    );
    expect(second.run).not.toHaveBeenCalled();
  });

  it('emails alert digests after the tick when email is on', async () => {
    const send = vi.fn(async () => ({ messageId: 'm1' }));
    const env = { DB: createTestDb(), EMAIL: { send } as unknown as SendEmail, EMAIL_FROM: 'alerts@mndex.example' } as Env;
    await env.DB.exec(
      `INSERT INTO customers (email, plan, alert_email, created_at, updated_at) VALUES ('a@example.com', 'pro', 'a@example.com', 'x', 'x');
       INSERT INTO watch_items (customer_id, kind, value, created_at) VALUES (1, 'parcel_pin', 'P1', '2026-12-06T14:00:00Z');
       INSERT INTO parcels (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at, state_pin, county_pin, county_fips)
         VALUES ('metrogis-parcels', 'P1', '2026-12-06T15:00:00Z', 'h', '2026-12-06T14:00:00Z', '2026-12-06T15:00:00Z', 'P1', 'P1', '27053');`,
    );
    await runIngest(env, NOW, [], noFetch);
    expect(send).toHaveBeenCalledOnce();
  });

  it('marks the tick finished at its start time, never moving the mark back', async () => {
    const env = { DB: createTestDb() } as Env;
    const mark = () => env.DB.prepare('SELECT finished_tick_at FROM ingest_ticks').first<string>('finished_tick_at');
    await runIngest(env, NOW, [], noFetch);
    expect(await mark()).toBe('2026-12-06T15:00:00Z');
    await runIngest(env, new Date('2026-12-06T14:00:00Z'), [], noFetch);
    expect(await mark()).toBe('2026-12-06T15:00:00Z');
  });

  it('claims each source before its run with the error back-off, which the saved result replaces', async () => {
    const env = { DB: createTestDb() } as Env;
    await env.DB.prepare("INSERT INTO ingest_state (source_id, cursor, next_due_at) VALUES ('big', 'keep', '2026-12-06T00:00:00Z')").run();
    const claims: unknown[] = [];
    const claimed = (id: string, intervalHours: number) =>
      source(
        id,
        async (context) => {
          claims.push(
            await context.db.prepare('SELECT source_id, cursor, next_due_at FROM ingest_state WHERE source_id = ?').bind(id).first(),
          );
          return { done: false, cursor: 'more', rowsChanged: 0 };
        },
        intervalHours,
      );
    await runIngest(env, NOW, [claimed('big', 24), claimed('hourly', 1)], noFetch);
    expect(claims).toEqual([
      { source_id: 'hourly', cursor: null, next_due_at: '2026-12-06T16:00:00Z' },
      { source_id: 'big', cursor: 'keep', next_due_at: '2026-12-06T21:00:00Z' },
    ]);
    expect(await state(env)).toMatchObject([
      { source_id: 'big', cursor: 'more', next_due_at: '2026-12-06T15:00:00Z' },
      { source_id: 'hourly', cursor: 'more', next_due_at: '2026-12-06T15:00:00Z' },
    ]);
  });

  it('backs off a source whose failure cannot be saved while D1 is overloaded, and still ends the tick', async () => {
    vi.useFakeTimers({ now: NOW });
    let overloaded = false;
    const env = { DB: createOverloadableDb(() => overloaded) } as Env;
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const heavy = source('heavy', async () => {
      overloaded = true;
      throw new Error(D1_OVERLOAD);
    });
    const next = source('next', async () => ({ done: true, cursor: null, rowsChanged: 0 }));
    await Promise.all([runIngest(env, NOW, [heavy, next], noFetch), vi.runAllTimersAsync()]);
    expect(next.run).not.toHaveBeenCalled();
    expect(failures(log)).toEqual([
      `[mndex] ingest heavy failed: ${D1_OVERLOAD}`,
      `[mndex] ingest stopped: the state of heavy could not be saved: ${D1_OVERLOAD}`,
      `[mndex] ingest could not mark the tick finished: ${D1_OVERLOAD}`,
      `[mndex] ingest could not push alerts: ${D1_OVERLOAD}`,
      `[mndex] ingest could not re-normalize stored rows: ${D1_OVERLOAD}`,
    ]);
    log.mockRestore();
    overloaded = false;
    expect(await state(env)).toMatchObject([{ source_id: 'heavy', cursor: null, next_due_at: '2026-12-06T21:00:00Z', last_error: null }]);
    expect(await env.DB.prepare('SELECT * FROM ingest_ticks').all()).toMatchObject({ results: [] });

    await runIngest(env, new Date('2026-12-06T16:00:00Z'), [heavy, next], noFetch);
    expect(heavy.run).toHaveBeenCalledOnce();
    expect(next.run).toHaveBeenCalledOnce();
  });

  // Production, 2026-12-10 06:10 UTC: D1 refused rochester-permits' last write and then its state, so the run lost the
  // place of 76,908 stored permits and the tick was never marked finished.
  it('lets a source finish a write D1 refuses just before the deadline, and keeps its place', async () => {
    vi.useFakeTimers({ now: NOW });
    let overloads = 1;
    const env = { DB: createOverloadableDb((sql) => sql.includes('INSERT INTO live_cache') && overloads-- > 0) } as Env;
    const late = source('late', async (context) => {
      vi.setSystemTime(context.budget.deadline - 3000);
      await context.db.prepare("INSERT INTO live_cache VALUES ('k', '{}', '2026-12-07T00:00:00Z')").run();
      return { done: false, cursor: 'next', rowsChanged: 1 };
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await Promise.all([runIngest(env, NOW, [late], noFetch), vi.runAllTimersAsync()]);
    log.mockRestore();
    expect(await state(env)).toMatchObject([{ source_id: 'late', cursor: 'next', last_error: null, in_pass: 1 }]);
  });

  it('retries a refused source write only while it can end by 12 minutes into the tick and 3 queries past the budget', async () => {
    vi.useFakeTimers({ now: NOW });
    const lateWrite = async (writeAtMs: number, queriesLeft: number) => {
      vi.setSystemTime(NOW);
      let overloads = 1;
      const env = { DB: createOverloadableDb((sql) => sql.includes('INSERT INTO live_cache') && overloads-- > 0) } as Env;
      const late = source('late', async (context) => {
        vi.setSystemTime(NOW.getTime() + writeAtMs);
        context.budget.queriesLeft = queriesLeft;
        await context.db.prepare("INSERT INTO live_cache VALUES ('k', '{}', '2026-12-07T00:00:00Z')").run();
        return { done: false, cursor: 'next', rowsChanged: 1 };
      });
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      await Promise.all([runIngest(env, NOW, [late], noFetch), vi.runAllTimersAsync()]);
      log.mockRestore();
      const [saved] = await state(env);
      return saved.last_error;
    };
    expect(await lateWrite(12 * MINUTE_MS - 10_001, 100)).toBeNull();
    expect(await lateWrite(12 * MINUTE_MS - 10_000, 100)).toBe(D1_OVERLOAD);
    expect(await lateWrite(MINUTE_MS, -2)).toBeNull();
    expect(await lateWrite(MINUTE_MS, -3)).toBe(D1_OVERLOAD);
  });

  it('retries a refused state save only while it can end by 12 minutes into the tick', async () => {
    vi.useFakeTimers({ now: NOW });
    const lateSave = async (saveAtMs: number) => {
      vi.setSystemTime(NOW);
      let overloads = 1;
      const env = {
        DB: createOverloadableDb((sql) => sql.includes('last_success_at, last_error, rows_changed') && overloads-- > 0),
      } as Env;
      const late = source('late', async (context) => {
        context.budget.queriesLeft = 0;
        vi.setSystemTime(NOW.getTime() + saveAtMs);
        return { done: false, cursor: 'next', rowsChanged: 0 };
      });
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      await Promise.all([runIngest(env, NOW, [late], noFetch), vi.runAllTimersAsync()]);
      log.mockRestore();
      return state(env);
    };
    expect(await lateSave(12 * MINUTE_MS - 10_001)).toMatchObject([{ cursor: 'next', last_error: null, in_pass: 1 }]);
    expect(await lateSave(12 * MINUTE_MS - 10_000)).toMatchObject([{ cursor: null, last_error: D1_OVERLOAD, in_pass: 0 }]);
  });

  it('saves a source result and finishes the tick while D1 is overloaded, even with the budget spent', async () => {
    vi.useFakeTimers({ now: NOW });
    let overloads = 2;
    const env = {
      DB: createOverloadableDb(
        (sql) => (sql.includes('last_success_at, last_error, rows_changed') || sql.includes('INSERT INTO ingest_ticks')) && overloads-- > 0,
      ),
    } as Env;
    const spent = source('spent', async (context) => {
      context.budget.queriesLeft = 0;
      vi.setSystemTime(context.budget.deadline);
      return { done: false, cursor: 'next', rowsChanged: 0 };
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await Promise.all([runIngest(env, NOW, [spent], noFetch), vi.runAllTimersAsync()]);
    log.mockRestore();
    expect(await state(env)).toMatchObject([{ source_id: 'spent', cursor: 'next', last_error: null, in_pass: 1 }]);
    expect(await env.DB.prepare('SELECT finished_tick_at FROM ingest_ticks').first('finished_tick_at')).toBe('2026-12-06T15:00:00Z');
  });

  it('re-normalizes stored rows last, with what is left of the tick budget', async () => {
    const env = { DB: createTestDb() } as Env;
    await env.DB.exec(`UPDATE normalize_state SET finished_at = NULL;
      INSERT INTO people_index (name, name_norm, entity_kind, role, record_table, record_id, source_id, first_seen_at)
        VALUES ('The Snelling Company', 'THE SNELLING', 'business', 'awardee', 'contract_awards', 1, 'connex', 'x')`);
    await runIngest(env, NOW, [], noFetch);
    expect(await env.DB.prepare('SELECT name_norm FROM people_index').first('name_norm')).toBe('SNELLING');
    expect(await env.DB.prepare('SELECT finished_at FROM normalize_state').first('finished_at')).toBe('2026-12-06T15:00:00Z');
  });

  it('keeps 2 minutes and 200 queries of each tick for an unfinished backfill, even when the sources would use them all', async () => {
    vi.useFakeTimers({ now: NOW });
    const env = { DB: createTestDb() } as Env;
    await env.DB.exec(`UPDATE normalize_state SET finished_at = NULL;
      INSERT INTO people_index (name, name_norm, entity_kind, role, record_table, record_id, source_id, first_seen_at)
        VALUES ('The Snelling Company', 'THE SNELLING', 'business', 'awardee', 'contract_awards', 1, 'connex', 'x')`);
    let seen: Budget | undefined;
    const everything = source('everything', async (context) => {
      seen = { ...context.budget };
      context.budget.queriesLeft = 0;
      vi.setSystemTime(context.budget.deadline);
      return { done: false, cursor: 'more', rowsChanged: 0 };
    });
    await runIngest(env, NOW, [everything], noFetch);
    expect(seen).toEqual({ deadline: NOW.getTime() + 8 * MINUTE_MS, queriesLeft: 850 - 5 - 200 });
    expect(await env.DB.prepare('SELECT name_norm FROM people_index').first('name_norm')).toBe('SNELLING');
    expect(await env.DB.prepare('SELECT finished_at FROM normalize_state').first('finished_at')).toBe('2026-12-06T15:00:00Z');
  });

  it('still runs one backfill page when a source runs past the end of the tick', async () => {
    vi.useFakeTimers({ now: NOW });
    const env = { DB: createTestDb() } as Env;
    await env.DB.exec(`UPDATE normalize_state SET finished_at = NULL;
      INSERT INTO people_index (name, name_norm, entity_kind, role, record_table, record_id, source_id, first_seen_at)
        VALUES ('The Snelling Company', 'THE SNELLING', 'business', 'awardee', 'contract_awards', 1, 'connex', 'x')`);
    const slow = source('slow', async (context) => {
      context.budget.queriesLeft = 0;
      vi.setSystemTime(context.budget.deadline + 2 * MINUTE_MS + 5000);
      return { done: false, cursor: 'more', rowsChanged: 0 };
    });
    await runIngest(env, NOW, [slow], noFetch);
    expect(await env.DB.prepare('SELECT name_norm FROM people_index').first('name_norm')).toBe('SNELLING');
  });

  it('gives that backfill page 30 seconds from when the alert steps end', async () => {
    vi.useFakeTimers({ now: NOW });
    const pageAfter = async (msEach: number) => {
      vi.setSystemTime(NOW);
      const { db } = createCountingDb(msEach);
      await backlog(db, 4000);
      const slow = source('slow', async (context) => {
        context.budget.queriesLeft = 0;
        vi.setSystemTime(NOW.getTime() + 10 * MINUTE_MS);
        return { done: false, cursor: 'more', rowsChanged: 0 };
      });
      await runIngest({ DB: db } as Env, NOW, [slow], noFetch);
      return backfillState(db);
    };
    expect(await pageAfter(29_999)).toEqual({ step: 0, after_id: 2000, finished_at: null });
    expect(await pageAfter(30_000)).toEqual({ step: 0, after_id: 0, finished_at: null });
  });

  it('runs no backfill page when a source ran so long that the page could pass the 15-minute wall limit', async () => {
    vi.useFakeTimers({ now: NOW });
    const snellingAfter = async (sourceEndMs: number) => {
      vi.setSystemTime(NOW);
      const env = { DB: createTestDb() } as Env;
      await env.DB.exec(`UPDATE normalize_state SET finished_at = NULL;
        INSERT INTO people_index (name, name_norm, entity_kind, role, record_table, record_id, source_id, first_seen_at)
          VALUES ('The Snelling Company', 'THE SNELLING', 'business', 'awardee', 'contract_awards', 1, 'connex', 'x')`);
      const slow = source('slow', async (context) => {
        context.budget.queriesLeft = 0;
        vi.setSystemTime(NOW.getTime() + sourceEndMs);
        return { done: false, cursor: 'more', rowsChanged: 0 };
      });
      await runIngest(env, NOW, [slow], noFetch);
      return env.DB.prepare('SELECT name_norm FROM people_index').first('name_norm');
    };
    expect(await snellingAfter(13 * MINUTE_MS - 1)).toBe('SNELLING');
    expect(await snellingAfter(13 * MINUTE_MS)).toBe('THE SNELLING');
    expect(await snellingAfter(14 * MINUTE_MS + 45_000)).toBe('THE SNELLING');
  });

  it('gives no backfill page once the backfill was finished at the start of the tick', async () => {
    vi.useFakeTimers({ now: NOW });
    const env = { DB: createTestDb() } as Env;
    const prepare = vi.spyOn(env.DB, 'prepare');
    const spent = source('spent', async (context) => {
      context.budget.queriesLeft = 0;
      vi.setSystemTime(context.budget.deadline + 5000);
      return { done: false, cursor: 'more', rowsChanged: 0 };
    });
    await runIngest(env, NOW, [spent], noFetch);
    expect(prepare.mock.calls.filter(([sql]) => sql.includes('FROM normalize_state'))).toEqual([
      ['SELECT 1 FROM normalize_state WHERE id = 1 AND finished_at IS NULL'],
    ]);
  });

  it('gives the sources the whole tick once the backfill is finished', async () => {
    vi.useFakeTimers({ now: NOW });
    const env = { DB: createTestDb() } as Env;
    let seen: Budget | undefined;
    const only = source('only', async (context) => {
      seen = { ...context.budget };
      return { done: true, cursor: null, rowsChanged: 0 };
    });
    await runIngest(env, NOW, [only], noFetch);
    expect(seen).toEqual({ deadline: NOW.getTime() + 10 * MINUTE_MS, queriesLeft: 850 - 5 });
  });

  it('keeps sources and backfill within 850 counted queries, leaving room under D1 1,000 for the alert steps', async () => {
    vi.useFakeTimers({ now: NOW });
    const { db, counter } = createCountingDb(0);
    await backlog(db, 80_000);
    await runIngest({ DB: db } as Env, NOW, [greedy()], noFetch);
    expect(counter.queries).toBeGreaterThanOrEqual(850);
    expect(counter.queries).toBeLessThanOrEqual(1000 - 92);
    expect(await backfillState(db)).toEqual({ step: 0, after_id: 66_000, finished_at: null });
  });

  it('keeps sources and backfill together within the 10-minute tick, past it by at most one backfill page', async () => {
    vi.useFakeTimers({ now: NOW });
    const { db } = createCountingDb(2000);
    await backlog(db, 80_000);
    await runIngest({ DB: db } as Env, NOW, [greedy()], noFetch);
    expect(Date.now() - NOW.getTime()).toBeLessThanOrEqual(10 * MINUTE_MS + 6 * 2000);
    expect(await backfillState(db)).toEqual({ step: 0, after_id: 20_000, finished_at: null });
  });

  it('still emails alerts when marking the tick finished and pushing alerts fail', async () => {
    vi.useFakeTimers({ now: NOW });
    const send = vi.fn(async () => ({ messageId: 'm1' }));
    const env = {
      DB: createOverloadableDb((sql) => sql.includes('INSERT INTO ingest_ticks') || sql.includes('webhook_url, webhook_secret')),
      EMAIL: { send } as unknown as SendEmail,
      EMAIL_FROM: 'alerts@mndex.example',
    } as Env;
    await env.DB.exec(
      `INSERT INTO ingest_ticks (id, finished_tick_at) VALUES (1, '2026-12-06T15:00:00Z');
       INSERT INTO customers (email, plan, alert_email, created_at, updated_at) VALUES ('a@example.com', 'pro', 'a@example.com', 'x', 'x');
       INSERT INTO watch_items (customer_id, kind, value, created_at) VALUES (1, 'parcel_pin', 'P1', '2026-12-06T14:00:00Z');
       INSERT INTO parcels (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at, state_pin, county_pin, county_fips)
         VALUES ('metrogis-parcels', 'P1', '2026-12-06T15:00:00Z', 'h', '2026-12-06T14:00:00Z', '2026-12-06T15:00:00Z', 'P1', 'P1', '27053');`,
    );
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await Promise.all([runIngest(env, NOW, [], noFetch), vi.runAllTimersAsync()]);
    expect(failures(log)).toEqual([
      `[mndex] ingest could not mark the tick finished: ${D1_OVERLOAD}`,
      `[mndex] ingest could not push alerts: ${D1_OVERLOAD}`,
    ]);
    log.mockRestore();
    expect(send).toHaveBeenCalledOnce();
  });

  it('starts no alert webhook or email that could end past 14.5 minutes into the tick', async () => {
    vi.useFakeTimers({ now: NOW });
    const send = vi.fn(async () => ({ messageId: 'm1' }));
    const post = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('ok'));
    const env = { DB: createTestDb(), EMAIL: { send } as unknown as SendEmail, EMAIL_FROM: 'alerts@mndex.example' } as Env;
    await env.DB.exec(
      `INSERT INTO ingest_ticks (id, finished_tick_at) VALUES (1, '2026-12-06T15:00:00Z');
       INSERT INTO customers (email, plan, alert_email, webhook_url, webhook_secret, created_at, updated_at)
         VALUES ('a@example.com', 'pro', 'a@example.com', 'https://hooks.example/a', 'whsec_test', 'x', 'x');
       INSERT INTO watch_items (customer_id, kind, value, created_at) VALUES (1, 'parcel_pin', 'P1', '2026-12-06T14:00:00Z');`,
    );
    const slow = source('slow', async () => {
      vi.setSystemTime(NOW.getTime() + 14 * MINUTE_MS + 25_000);
      return { done: true, cursor: null, rowsChanged: 0 };
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await runIngest(env, NOW, [slow], noFetch);
    expect(log).toHaveBeenCalledWith('[mndex] alert webhooks left to the next tick: 1 customer');
    expect(log).toHaveBeenCalledWith('[mndex] alert emails left to the next tick: 1 customer');
    log.mockRestore();
    expect(post).not.toHaveBeenCalled();
    post.mockRestore();
    expect(send).not.toHaveBeenCalled();
  });

  // Webhooks take up to 10 s each, so alerts must not also wait on D1 retries past the deadline.
  it('gives the alert steps no retries past the deadline', async () => {
    vi.useFakeTimers({ now: NOW });
    let webhookQueries = 0;
    let emailQueries = 0;
    const env = {
      DB: createOverloadableDb(
        (sql) =>
          (sql.includes('webhook_url, webhook_secret') && ++webhookQueries > 0) || (sql.includes('id, alert_email') && ++emailQueries > 0),
      ),
      EMAIL: { send: vi.fn() } as unknown as SendEmail,
      EMAIL_FROM: 'alerts@mndex.example',
    } as Env;
    const slow = source('slow', async (context) => {
      vi.setSystemTime(context.budget.deadline + 30_000);
      return { done: true, cursor: null, rowsChanged: 0 };
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await Promise.all([runIngest(env, NOW, [slow], noFetch), vi.runAllTimersAsync()]);
    expect(failures(log)).toEqual([
      `[mndex] ingest could not push alerts: ${D1_OVERLOAD}`,
      `[mndex] ingest could not email alerts: ${D1_OVERLOAD}`,
    ]);
    log.mockRestore();
    expect(webhookQueries).toBe(1);
    expect(emailQueries).toBe(1);
  });

  it('starts an alert webhook and email that can end by 14.5 minutes into the tick, and none that could end later', async () => {
    vi.useFakeTimers({ now: NOW });
    const alertsAfter = async (sourceEndMs: number) => {
      vi.setSystemTime(NOW);
      const send = vi.fn(async () => ({ messageId: 'm1' }));
      const post = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('ok'));
      const env = { DB: createTestDb(), EMAIL: { send } as unknown as SendEmail, EMAIL_FROM: 'alerts@mndex.example' } as Env;
      await env.DB.exec(
        `INSERT INTO customers (email, plan, alert_email, webhook_url, webhook_secret, created_at, updated_at)
           VALUES ('a@example.com', 'pro', 'a@example.com', 'https://hooks.example/a', 'whsec_test', 'x', 'x');
         INSERT INTO watch_items (customer_id, kind, value, created_at) VALUES (1, 'parcel_pin', 'P1', '2026-12-06T14:00:00Z');
         INSERT INTO parcels (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at, state_pin, county_pin, county_fips)
           VALUES ('metrogis-parcels', 'P1', '2026-12-06T15:00:00Z', 'h', '2026-12-06T14:00:00Z', '2026-12-06T15:00:00Z', 'P1', 'P1', '27053');`,
      );
      const slow = source('slow', async () => {
        vi.setSystemTime(NOW.getTime() + sourceEndMs);
        return { done: true, cursor: null, rowsChanged: 0 };
      });
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      await runIngest(env, NOW, [slow], noFetch);
      log.mockRestore();
      const calls = { posts: post.mock.calls.length, sends: send.mock.calls.length };
      post.mockRestore();
      return calls;
    };
    expect(await alertsAfter(14.5 * MINUTE_MS - 10_000)).toEqual({ posts: 1, sends: 1 });
    expect(await alertsAfter(14.5 * MINUTE_MS - 9_999)).toEqual({ posts: 0, sends: 0 });
  });

  it('waits out a D1 overload and finishes the source', async () => {
    vi.useFakeTimers({ now: NOW });
    let overloads = 1;
    const env = { DB: createOverloadableDb((sql) => sql.includes('INSERT INTO live_cache') && overloads-- > 0) } as Env;
    const writer = source('writer', async (context) => {
      await context.db.batch([context.db.prepare("INSERT INTO live_cache VALUES ('k', '{}', '2026-12-07T00:00:00Z')")]);
      return { done: true, cursor: null, rowsChanged: 1 };
    });
    await Promise.all([runIngest(env, NOW, [writer], noFetch), vi.runAllTimersAsync()]);
    expect(await state(env)).toMatchObject([{ source_id: 'writer', last_error: null, rows_changed: 1 }]);
    expect(Date.now()).toBe(NOW.getTime() + 10_000);
  });

  it('fails only the source whose writes stay overloaded', async () => {
    vi.useFakeTimers({ now: NOW });
    let tries = 0;
    const env = { DB: createOverloadableDb((sql) => sql.includes('INSERT INTO live_cache') && ++tries > 0) } as Env;
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const stuck = source('stuck', async (context) => {
      await context.db.prepare("INSERT INTO live_cache VALUES ('k', '{}', '2026-12-07T00:00:00Z')").run();
      return { done: true, cursor: null, rowsChanged: 1 };
    });
    const next = source('next', async () => ({ done: true, cursor: null, rowsChanged: 0 }));
    await Promise.all([runIngest(env, NOW, [stuck, next], noFetch), vi.runAllTimersAsync()]);
    expect(failures(log)).toEqual([`[mndex] ingest stuck failed: ${D1_OVERLOAD}`]);
    log.mockRestore();
    expect(tries).toBe(4);
    expect(await state(env)).toMatchObject([
      { source_id: 'next', last_error: null },
      { source_id: 'stuck', last_error: D1_OVERLOAD, next_due_at: '2026-12-06T21:00:00Z' },
    ]);
    expect(await env.DB.prepare('SELECT finished_tick_at FROM ingest_ticks').first('finished_tick_at')).toBe('2026-12-06T15:00:00Z');
  });
});
