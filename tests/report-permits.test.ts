import { describe, expect, it } from 'vitest';
import { notNewerThan } from '../src/ingest/report-permits.js';
import { createTestDb } from './d1.js';

describe('notNewerThan', () => {
  it('lets a report replace a permit only when it is not older, and always when either side has no date', async () => {
    const db = createTestDb();
    const permit = (id: string, asOf: string | null) =>
      db
        .prepare(`INSERT INTO permits (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at,
          changed_at, permit_number, status) VALUES ('moorhead-permits', ?1, 'x', ?2, 'h', 'x', 'x', ?1, 'issued')`)
        .bind(id, asOf)
        .run();
    await permit('dated', '2099-03-01');
    await permit('undated', null);
    const allows = async (id: string, asOf: string | null) =>
      (await db
        .prepare(`SELECT ${notNewerThan('?2')} AS ok FROM permits WHERE source_record_id = ?1`)
        .bind(id, asOf)
        .first('ok')) === 1;
    expect(await allows('dated', '2099-02-01')).toBe(false);
    expect(await allows('dated', '2099-03-01')).toBe(true);
    expect(await allows('dated', '2099-04-01')).toBe(true);
    expect(await allows('dated', null)).toBe(true);
    expect(await allows('undated', '2099-02-01')).toBe(true);
    expect(await allows('undated', null)).toBe(true);
  });
});
