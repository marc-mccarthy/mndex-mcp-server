import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

export const MIGRATIONS_DIR = join(import.meta.dirname, '..', 'migrations');

export function migrationFiles(): string[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort();
}

class TestStatement {
  constructor(
    private readonly db: DatabaseSync,
    readonly sql: string,
    private readonly params: SQLInputValue[] = [],
  ) {}

  bind(...values: unknown[]): TestStatement {
    return new TestStatement(this.db, this.sql, values as SQLInputValue[]);
  }

  async first<T>(column?: string): Promise<T | null> {
    const row = this.db.prepare(this.sql).get(...this.params) as Record<string, unknown> | undefined;
    if (row === undefined) return null;
    return (column === undefined ? row : row[column]) as T;
  }

  async all<T>(): Promise<TestResult<T>> {
    return this.execute() as TestResult<T>;
  }

  async raw<T>(): Promise<T[]> {
    return this.execute().results.map((row) => Object.values(row) as T);
  }

  async run(): Promise<TestResult<Record<string, unknown>>> {
    return this.execute();
  }

  execute(): TestResult<Record<string, unknown>> {
    const statement = this.db.prepare(this.sql);
    if (statement.columns().length > 0) {
      const results = statement.all(...this.params) as Record<string, unknown>[];
      return { results, success: true, meta: { changes: 0, last_row_id: 0 } };
    }
    const result = statement.run(...this.params);
    return { results: [], success: true, meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } };
  }
}

interface TestResult<T> {
  results: T[];
  success: true;
  meta: { changes: number; last_row_id: number };
}

// A D1-shaped wrapper over node:sqlite, so ingestion and tool tests run real SQL against the migrations.
class TestD1 {
  constructor(readonly db: DatabaseSync) {}

  prepare(sql: string): TestStatement {
    return new TestStatement(this.db, sql);
  }

  async batch(statements: TestStatement[]): Promise<TestResult<Record<string, unknown>>[]> {
    this.db.exec('BEGIN');
    try {
      const results = statements.map((statement) => statement.execute());
      this.db.exec('COMMIT');
      return results;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  async exec(sql: string): Promise<{ count: number; duration: number }> {
    this.db.exec(sql);
    return { count: 1, duration: 0 };
  }
}

export function createTestDb(): D1Database {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const file of migrationFiles()) {
    db.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
  }
  return new TestD1(db) as unknown as D1Database;
}

export const D1_OVERLOAD = 'D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window.';

// A test D1 where each statement or batch whose SQL `overloaded` picks fails as an overloaded D1 does, before it runs.
export function createOverloadableDb(overloaded: (sql: string) => boolean): D1Database {
  const db = createTestDb() as unknown as TestD1;
  const check = (...statements: TestStatement[]) => {
    if (overloaded(statements.map((statement) => statement.sql).join(';\n'))) throw new Error(D1_OVERLOAD);
  };
  const failing = (statement: TestStatement): TestStatement =>
    new Proxy(statement, {
      get(target, key) {
        if (key === 'bind') return (...values: unknown[]) => failing(target.bind(...values));
        const value = Reflect.get(target, key);
        if (typeof value !== 'function') return value;
        if (key === 'execute') return value.bind(target);
        return async (...args: unknown[]) => {
          check(target);
          return value.apply(target, args);
        };
      },
    });
  return {
    prepare: (sql: string) => failing(db.prepare(sql)),
    batch: async (statements: TestStatement[]) => {
      check(...statements);
      return db.batch(statements);
    },
    exec: (sql: string) => db.exec(sql),
  } as unknown as D1Database;
}
