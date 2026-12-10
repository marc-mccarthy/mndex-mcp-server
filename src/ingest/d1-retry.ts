import type { Budget } from './source.js';

// D1 refuses a database's queries for a while after it uses too much CPU or memory in a 10-second window, so the
// first retry waits that window out.
export const OVERLOAD_WAITS_MS = [10_000, 20_000, 40_000];

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isOverload(error: unknown): boolean {
  return String(error).includes('D1 DB is overloaded');
}

// Ingest batches end the same when run twice (upserts, delete-then-insert), so one D1 refused can run again; each
// retry is one more query of the tick. A retry may run past the deadline up to retryUntil, so a source's last write
// near the deadline still lands and the source pauses with its place instead of failing.
async function retryOverload<T>(call: () => Promise<T>, budget: Budget, retryUntil: number | undefined): Promise<T> {
  for (const wait of OVERLOAD_WAITS_MS) {
    try {
      return await call();
    } catch (error) {
      const until = Math.max(retryUntil ?? 0, budget.deadline);
      if (!isOverload(error) || budget.queriesLeft < 1 || Date.now() + wait >= until) throw error;
      console.error(`[mndex] D1 is overloaded; trying again in ${wait / 1000} s`);
      await sleep(wait);
      budget.queriesLeft -= 1;
    }
  }
  return call();
}

// The ingest's view of D1: every statement call and batch retries a D1 overload within the tick's budget.
export function retryingDb(db: D1Database, budget: Budget, retryUntil?: number): D1Database {
  const plain = new WeakMap<object, D1PreparedStatement>();
  const retry = <T>(call: () => Promise<T>) => retryOverload(call, budget, retryUntil);
  const wrap = (statement: D1PreparedStatement): D1PreparedStatement => {
    const wrapped = {
      bind: (...values: unknown[]) => wrap(statement.bind(...values)),
      first: (column?: string) => retry(() => (column === undefined ? statement.first() : statement.first(column))),
      run: () => retry(() => statement.run()),
      all: () => retry(() => statement.all()),
      raw: (options?: { columnNames?: false }) => retry(() => statement.raw(options)),
    };
    plain.set(wrapped, statement);
    return wrapped as unknown as D1PreparedStatement;
  };
  const wrappedDb = {
    prepare: (sql: string) => wrap(db.prepare(sql)),
    batch: (statements: D1PreparedStatement[]) => retry(() => db.batch(statements.map((statement) => plain.get(statement) ?? statement))),
  };
  return wrappedDb as unknown as D1Database;
}
