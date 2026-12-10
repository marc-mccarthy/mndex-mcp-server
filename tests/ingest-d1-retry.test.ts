import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { retryingDb } from '../src/ingest/d1-retry.js';
import type { Budget } from '../src/ingest/source.js';
import { createOverloadableDb, createTestDb, D1_OVERLOAD } from './d1.js';

const MINUTE = 60 * 1000;

// Overloads the first `times` calls whose SQL mentions `marker`, and records when each of its calls came.
function overloadedFor(times: number, marker = 'items') {
  const calls: number[] = [];
  const db = createOverloadableDb((sql) => {
    if (!sql.includes(marker)) return false;
    calls.push(Date.now());
    return calls.length <= times;
  });
  return { db, calls };
}

async function settled<T>(promise: Promise<T>): Promise<T> {
  await vi.runAllTimersAsync();
  return promise;
}

describe('retryingDb', () => {
  let log: MockInstance<typeof console.error>;
  beforeEach(() => {
    log = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    log.mockRestore();
  });

  const budget = (queriesLeft = 100): Budget => ({ deadline: Date.now() + 10 * MINUTE, queriesLeft });

  it('retries an overloaded batch after 10, 20 and 40 seconds and counts each retry as a query', async () => {
    vi.useFakeTimers({ now: 0 });
    const { db: inner, calls } = overloadedFor(3);
    await inner.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT)');
    const left = budget();
    const db = retryingDb(inner, left);
    const results = await settled(
      db.batch([
        db.prepare('INSERT INTO items (name) VALUES (?)').bind('a'),
        inner.prepare('INSERT INTO items (name) VALUES (?)').bind('b'),
      ]),
    );
    expect(results).toHaveLength(2);
    expect(calls).toEqual([0, 10_000, 30_000, 70_000]);
    expect(log.mock.calls).toEqual([
      ['[mndex] D1 is overloaded; trying again in 10 s'],
      ['[mndex] D1 is overloaded; trying again in 20 s'],
      ['[mndex] D1 is overloaded; trying again in 40 s'],
    ]);
    expect(left.queriesLeft).toBe(97);
    expect(await inner.prepare('SELECT name FROM items ORDER BY id').all()).toMatchObject({ results: [{ name: 'a' }, { name: 'b' }] });
  });

  it('retries each kind of statement call', async () => {
    vi.useFakeTimers({ now: 0 });
    let overloads = 0;
    const inner = createOverloadableDb((sql) => sql.includes('items') && overloads++ % 2 === 0);
    await inner.exec("CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO items (name) VALUES ('a')");
    const left = budget();
    const db = retryingDb(inner, left);
    expect(await settled(db.prepare('UPDATE items SET name = ? WHERE id = 1').bind('b').run())).toMatchObject({ success: true });
    expect(await settled(db.prepare('SELECT name FROM items').first())).toEqual({ name: 'b' });
    expect(await settled(db.prepare('SELECT name FROM items').first('name'))).toBe('b');
    expect(await settled(db.prepare('SELECT name FROM items').all())).toMatchObject({ results: [{ name: 'b' }] });
    expect(await settled(db.prepare('SELECT name FROM items').raw())).toEqual([['b']]);
    expect(overloads).toBe(10);
    expect(left.queriesLeft).toBe(95);
  });

  it('gives up after three retries with the overload error', async () => {
    vi.useFakeTimers({ now: 0 });
    const { db: inner, calls } = overloadedFor(9);
    const db = retryingDb(inner, budget());
    const run = db.prepare('SELECT * FROM items').all();
    const failed = expect(run).rejects.toThrow(D1_OVERLOAD);
    await vi.runAllTimersAsync();
    await failed;
    expect(calls).toHaveLength(4);
  });

  it('never retries any other error', async () => {
    vi.useFakeTimers({ now: 0 });
    const left = budget();
    await expect(retryingDb(createTestDb(), left).prepare('SELECT * FROM missing').all()).rejects.toThrow('no such table');
    expect(left.queriesLeft).toBe(100);
  });

  it('stops retrying when the tick has no query or not enough time left for the wait', async () => {
    vi.useFakeTimers({ now: 0 });
    const noQueries = overloadedFor(1);
    await expect(retryingDb(noQueries.db, budget(0)).prepare('SELECT * FROM items').all()).rejects.toThrow(D1_OVERLOAD);
    expect(noQueries.calls).toHaveLength(1);

    const late = overloadedFor(2);
    const run = retryingDb(late.db, { deadline: 25_000, queriesLeft: 100 }).prepare('SELECT * FROM items').all();
    const failed = expect(run).rejects.toThrow(D1_OVERLOAD);
    await vi.runAllTimersAsync();
    await failed;
    expect(late.calls).toEqual([0, 10_000]);
  });

  // Production, 2026-12-10 06:10 UTC: rochester-permits' last write hit an overload 3 s before the deadline, failed,
  // and the run lost the place of the 76,908 permits it had stored.
  it('keeps retrying past the deadline until the time it is given, when the budget still has queries', async () => {
    vi.useFakeTimers({ now: 0 });
    const late = overloadedFor(2);
    const run = retryingDb(late.db, { deadline: 25_000, queriesLeft: 100 }, { until: 100_000, extraQueries: 0 })
      .prepare('SELECT * FROM items')
      .all();
    const failed = expect(run).rejects.toThrow('no such table');
    await vi.runAllTimersAsync();
    await failed;
    expect(late.calls).toEqual([0, 10_000, 30_000]);
  });

  it('lets a late write retry a few times past the query budget, and no further', async () => {
    vi.useFakeTimers({ now: 0 });
    const spent = overloadedFor(9);
    const left: Budget = { deadline: 1_000_000, queriesLeft: 0 };
    const run = retryingDb(spent.db, left, { until: 1_000_000, extraQueries: 2 }).prepare('SELECT * FROM items').all();
    const failed = expect(run).rejects.toThrow(D1_OVERLOAD);
    await vi.runAllTimersAsync();
    await failed;
    expect(spent.calls).toEqual([0, 10_000, 30_000]);
    expect(left.queriesLeft).toBe(-2);
  });
});
