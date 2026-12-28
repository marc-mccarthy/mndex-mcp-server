import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { notNewerThan } from '../src/ingest/report-permits.js';
import { type RecordUpsert, recordUpsert, upsertStatements } from '../src/ingest/upsert.js';
import { createTestDb } from './d1.js';

const SRC = join(import.meta.dirname, '..', 'src');
const T1 = '2026-12-06T15:00:00Z';
const T2 = '2026-12-07T15:00:00Z';
const T3 = '2026-12-08T15:00:00Z';
const A1 = '2026-12-05T10:00:00Z';
const A2 = '2026-12-06T10:00:00Z';

const insert = (
  set: string,
  pin = '',
) => `INSERT INTO permits (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at,
  permit_number, status, description${pin === '' ? '' : ', state_pin'}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?${pin})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, ${set}removed_at = NULL,
    changed_at = CASE WHEN permits.content_hash = excluded.content_hash THEN permits.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, description = excluded.description`;
const AS_OF = 'source_as_of = excluded.source_as_of, ';
const PLAIN = recordUpsert(insert(AS_OF));
const NO_AS_OF = recordUpsert(insert(''));
const PINNED = recordUpsert(`${insert(AS_OF, ', ?')}, state_pin = excluded.state_pin`, { unhashed: { state_pin: '?11' } });
const DATED = recordUpsert(insert(AS_OF), { when: notNewerThan });

const changes = async (db: D1Database) => (await db.prepare('SELECT total_changes() AS n').first<number>('n')) as number;

// What each of the two statements returned, and how many rows the pair wrote.
async function write(db: D1Database, upsert: RecordUpsert, now: string, asOf: string | null, hash: string, ...values: unknown[]) {
  const before = await changes(db);
  const statements = upsertStatements(db, upsert, 'test', 'P1', now, asOf, hash, now, now, 'P1', 'issued', ...values);
  const results = await db.batch<{ changed_at: string }>(statements);
  return { returned: results.map((result) => result.results.map((row) => row.changed_at)), written: (await changes(db)) - before };
}

const stored = (db: D1Database) =>
  db
    .prepare('SELECT fetched_at, source_as_of, content_hash, first_seen_at, changed_at, removed_at, description, state_pin FROM permits')
    .first();

describe('recordUpsert', () => {
  it('builds a touch of fetched_at and source_as_of, and an upsert that skips an unchanged record', () => {
    expect(PLAIN.touch).toBe(`UPDATE permits SET fetched_at = ?3, source_as_of = ?4
  WHERE source_id = ?1 AND source_record_id = ?2 AND content_hash = ?5 AND removed_at IS NULL
  RETURNING changed_at`);
    expect(PLAIN.upsert).toBe(`${insert(AS_OF)}
  WHERE (permits.content_hash IS NOT excluded.content_hash
    OR permits.removed_at IS NOT NULL)
  RETURNING changed_at`);
    expect(PLAIN.touchBinds).toBe(5);
  });

  it('leaves source_as_of out of the touch when the upsert does not set it', () => {
    expect(NO_AS_OF.touch).toBe(`UPDATE permits SET fetched_at = ?3
  WHERE source_id = ?1 AND source_record_id = ?2 AND content_hash = ?5 AND removed_at IS NULL
  RETURNING changed_at`);
    expect(NO_AS_OF.touchBinds).toBe(5);
  });

  it('compares each unhashed column in both statements and binds the touch up to its last parameter', () => {
    const upsert = recordUpsert(insert(AS_OF), { unhashed: { state_pin: '?11', county_fips: 'coalesce(?9, ?12)' } });
    expect(upsert.touch).toBe(`UPDATE permits SET fetched_at = ?3, source_as_of = ?4
  WHERE source_id = ?1 AND source_record_id = ?2 AND content_hash = ?5 AND removed_at IS NULL AND state_pin IS (?11) AND county_fips IS (coalesce(?9, ?12))
  RETURNING changed_at`);
    expect(upsert.upsert).toBe(`${insert(AS_OF)}
  WHERE (permits.content_hash IS NOT excluded.content_hash
    OR permits.removed_at IS NOT NULL OR permits.state_pin IS NOT excluded.state_pin OR permits.county_fips IS NOT excluded.county_fips)
  RETURNING changed_at`);
    expect(upsert.touchBinds).toBe(12);
  });

  it('puts the when condition on both statements', () => {
    expect(DATED.touch).toBe(`UPDATE permits SET fetched_at = ?3, source_as_of = ?4
  WHERE source_id = ?1 AND source_record_id = ?2 AND content_hash = ?5 AND removed_at IS NULL AND (?4 IS NULL OR permits.source_as_of IS NULL OR permits.source_as_of <= ?4)
  RETURNING changed_at`);
    expect(DATED.upsert).toBe(`${insert(AS_OF)}
  WHERE (excluded.source_as_of IS NULL OR permits.source_as_of IS NULL OR permits.source_as_of <= excluded.source_as_of) AND (permits.content_hash IS NOT excluded.content_hash
    OR permits.removed_at IS NOT NULL)
  RETURNING changed_at`);
  });

  it('reads the table from an upsert built for any table', () => {
    expect(recordUpsert('INSERT INTO meetings (source_id) VALUES (?)').touch).toContain('UPDATE meetings SET fetched_at = ?3\n');
  });
});

describe('upsertStatements', () => {
  it('inserts a new record through the upsert alone', async () => {
    const db = createTestDb();
    expect(await write(db, PLAIN, T1, A1, 'h1', 'deck')).toEqual({ returned: [[], [T1]], written: 1 });
    expect(await stored(db)).toEqual({
      fetched_at: T1,
      source_as_of: A1,
      content_hash: 'h1',
      first_seen_at: T1,
      changed_at: T1,
      removed_at: null,
      description: 'deck',
      state_pin: null,
    });
  });

  it('moves only fetched_at and source_as_of of an unchanged record, through the touch alone', async () => {
    const db = createTestDb();
    await write(db, PLAIN, T1, A1, 'h1', 'deck');
    expect(await write(db, PLAIN, T2, A2, 'h1', 'not written: the hash says nothing changed')).toEqual({
      returned: [[T1], []],
      written: 1,
    });
    expect(await stored(db)).toMatchObject({ fetched_at: T2, source_as_of: A2, first_seen_at: T1, changed_at: T1, description: 'deck' });
  });

  it('writes every column of a changed record and moves changed_at, keeping first_seen_at', async () => {
    const db = createTestDb();
    await write(db, PLAIN, T1, A1, 'h1', 'deck');
    expect(await write(db, PLAIN, T2, A2, 'h2', 'garage')).toEqual({ returned: [[], [T2]], written: 1 });
    expect(await stored(db)).toMatchObject({
      fetched_at: T2,
      source_as_of: A2,
      content_hash: 'h2',
      first_seen_at: T1,
      changed_at: T2,
      description: 'garage',
    });
  });

  it('clears removed_at when a removed record comes back unchanged, without moving changed_at', async () => {
    const db = createTestDb();
    await write(db, PLAIN, T1, A1, 'h1', 'deck');
    await db.prepare('UPDATE permits SET removed_at = ?').bind(T2).run();
    expect(await write(db, PLAIN, T3, A2, 'h1', 'deck')).toEqual({ returned: [[], [T1]], written: 1 });
    expect(await stored(db)).toMatchObject({ fetched_at: T3, source_as_of: A2, changed_at: T1, removed_at: null });
  });

  it('keeps the stored source_as_of when the upsert does not set it', async () => {
    const db = createTestDb();
    await write(db, NO_AS_OF, T1, A1, 'h1', 'deck');
    expect(await write(db, NO_AS_OF, T2, A2, 'h1', 'deck')).toEqual({ returned: [[T1], []], written: 1 });
    expect(await stored(db)).toMatchObject({ fetched_at: T2, source_as_of: A1 });
  });

  it('rewrites a record whose unhashed column differs, without moving changed_at, and touches it when it is the same', async () => {
    const db = createTestDb();
    await write(db, PINNED, T1, A1, 'h1', 'deck', 'PIN-1');
    expect(await write(db, PINNED, T2, A2, 'h1', 'deck', 'PIN-1')).toEqual({ returned: [[T1], []], written: 1 });
    expect(await write(db, PINNED, T3, A2, 'h1', 'deck', 'PIN-2')).toEqual({ returned: [[], [T1]], written: 1 });
    expect(await stored(db)).toMatchObject({ fetched_at: T3, changed_at: T1, state_pin: 'PIN-2' });
    expect(await write(db, PINNED, T3, A2, 'h1', 'deck', null)).toEqual({ returned: [[], [T1]], written: 1 });
    expect(await stored(db)).toMatchObject({ state_pin: null });
    expect(await write(db, PINNED, T3, A2, 'h1', 'deck', null)).toEqual({ returned: [[T1], []], written: 1 });
  });

  it('writes nothing when the when condition fails, changed or not', async () => {
    const db = createTestDb();
    await write(db, DATED, T1, A2, 'h1', 'deck');
    expect(await write(db, DATED, T2, A1, 'h1', 'deck')).toEqual({ returned: [[], []], written: 0 });
    expect(await write(db, DATED, T2, A1, 'h2', 'garage')).toEqual({ returned: [[], []], written: 0 });
    expect(await stored(db)).toMatchObject({ fetched_at: T1, source_as_of: A2, content_hash: 'h1', description: 'deck' });
    expect(await write(db, DATED, T2, A2, 'h1', 'deck')).toEqual({ returned: [[T1], []], written: 1 });
    expect(await write(db, DATED, T3, null, 'h2', 'garage')).toEqual({ returned: [[], [T3]], written: 1 });
  });

  it('returns changed_at once for each time a record is written in one tick, as the unfiltered upsert did', async () => {
    const db = createTestDb();
    const pair = () => upsertStatements(db, PLAIN, 'test', 'P1', T1, A1, 'h1', T1, T1, 'P1', 'issued', 'deck');
    const results = await db.batch<{ changed_at: string }>([...pair(), ...pair()]);
    expect(results.map((result) => result.results)).toEqual([[], [{ changed_at: T1 }], [{ changed_at: T1 }], []]);
  });
});

describe('the cost of an unchanged record', () => {
  it('touches no index of any table that holds content-hashed records', async () => {
    const db = createTestDb();
    const { results: tables } = await db
      .prepare("SELECT m.name FROM sqlite_master m JOIN pragma_table_info(m.name) c ON c.name = 'content_hash' WHERE m.type = 'table'")
      .all<{ name: string }>();
    expect(tables.map((table) => table.name).sort()).toEqual([
      'business_licenses',
      'contract_awards',
      'environmental_sites',
      'inspections',
      'licenses',
      'meetings',
      'opportunities',
      'parcels',
      'payments',
      'permits',
    ]);
    for (const { name } of tables) {
      const { touch } = recordUpsert(`INSERT INTO ${name} DO UPDATE SET source_as_of = excluded.source_as_of`);
      const indexWrites = async (sql: string) =>
        (await db.prepare(`EXPLAIN ${sql}`).all<{ opcode: string }>()).results.filter((step) => /^Idx(Insert|Delete)$/.test(step.opcode))
          .length;
      expect(await indexWrites(touch), name).toBe(0);
      expect(await indexWrites(touch.replace('SET fetched_at = ?3', 'SET fetched_at = ?3, changed_at = ?3')), name).toBeGreaterThan(0);
    }
  });

  it('is kept low by every loader: each content-hash upsert goes through recordUpsert', () => {
    const count = (text: string, pattern: RegExp) => Array.from(text.matchAll(pattern)).length;
    const files = (readdirSync(SRC, { recursive: true }) as string[]).filter(
      (file) => file.endsWith('.ts') && file !== join('ingest', 'upsert.ts'),
    );
    let wrapped = 0;
    for (const file of files) {
      const text = readFileSync(join(SRC, file), 'utf8');
      const upserts = count(text, /recordUpsert\(\s*`INSERT INTO/g);
      expect(count(text, /ON\s+CONFLICT\s*\(\s*source_id\s*,\s*source_record_id\s*\)/gi), file).toBe(upserts);
      expect(count(text, /(?<![.\w])content_hash\s*=\s*excluded\.content_hash/gi), file).toBe(upserts);
      expect(count(text, /RETURNING\s+changed_at/gi), file).toBe(0);
      expect(count(text, /\.(touch|upsert)\b(?!\()/g), file).toBe(0);
      wrapped += upserts;
    }
    expect(wrapped).toBeGreaterThanOrEqual(48);
  });
});
