import { describe, expect, it } from 'vitest';
import { SOURCE_INFO } from '../src/tools/sources.js';
import { callTool, failingDb, type ToolResult } from './bid-rows.js';
import { createTestDb } from './d1.js';

interface Payment {
  payee: string;
  norm: string;
  year: number;
  cents: number | null;
  removed_at?: string;
}

const PAYMENTS: Payment[] = [
  { payee: 'Acme Builders', norm: 'ACME BUILDERS', year: 2026, cents: 500000 },
  { payee: 'Acme Builders', norm: 'ACME BUILDERS', year: 2025, cents: 900000 },
  { payee: 'Zenith Co', norm: 'ZENITH', year: 2026, cents: 2000000 },
  { payee: 'Acme Builders Holdings', norm: 'ACME BUILDERS HOLDINGS', year: 2026, cents: null },
  { payee: 'Acme Builders', norm: 'ACME BUILDERS', year: 2024, cents: 100, removed_at: '2026-12-01T06:00:00Z' },
  { payee: 'Example Refund', norm: 'EXAMPLE REFUND', year: 2026, cents: -5000 },
];

async function dbWith(payments: Payment[]): Promise<D1Database> {
  const db = createTestDb();
  for (const [index, payment] of payments.entries()) {
    await db
      .prepare(
        `INSERT INTO payments (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at,
          changed_at, removed_at, payer_agency_id, payee_name, payee_name_norm, budget_year, amount_cents)
        VALUES ('mmb-transparency', ?1, '2026-12-06T08:00:00Z', CASE WHEN ?6 IS NULL THEN NULL ELSE '2026-12-05' END,
          'hash', '2026-12-01T06:00:00Z',
          '2026-12-01T06:00:00Z', ?2, 'state-mn', ?3, ?4, ?5, ?6)`,
      )
      .bind(`P${index + 1}`, payment.removed_at ?? null, payment.payee, payment.norm, payment.year, payment.cents)
      .run();
  }
  return db;
}

const call = (db: D1Database, args: Record<string, unknown>) => callTool(db, 'mndex_vendor_payments', args);

function body(result: ToolResult) {
  const [content] = result.content as { type: string; text: string }[];
  return JSON.parse(content.text) as { notice?: string; payments: Record<string, unknown>[]; next_cursor: string | null };
}

const rows = (result: ToolResult) => body(result).payments.map((payment) => `${payment.payee_name} ${payment.budget_year}`);

const errorText = (result: ToolResult) => (result.content as { text: string }[])[0].text;

describe('mndex_vendor_payments', () => {
  it('ranks payee-years by total, unknown amounts last, leaving out removed rows', async () => {
    const result = await call(await dbWith(PAYMENTS), {});
    expect(result.isError).toBeFalsy();
    expect(rows(result)).toEqual([
      'Zenith Co 2026',
      'Acme Builders 2025',
      'Acme Builders 2026',
      'Example Refund 2026',
      'Acme Builders Holdings 2026',
    ]);
    expect(body(result).notice).toBeUndefined();
    expect(body(result).next_cursor).toBeNull();
  });

  it('gives each payment its amount, payer and source', async () => {
    const [payment] = body(await call(await dbWith(PAYMENTS), { budget_year: 2025 })).payments;
    expect(payment).toEqual({
      payee_name: 'Acme Builders',
      budget_year: 2025,
      amount_dollars: 9000,
      payer_agency_id: 'state-mn',
      source: {
        id: 'mmb-transparency',
        name: SOURCE_INFO['mmb-transparency'].name,
        link: SOURCE_INFO['mmb-transparency'].url,
        as_of: '2026-12-05',
      },
    });
  });

  it('finds a payee by name words as possible matches, and filters by year and amount', async () => {
    const db = await dbWith(PAYMENTS);
    const acme = await call(db, { payee: 'acme builders, inc.' });
    expect(rows(acme)).toEqual(['Acme Builders 2025', 'Acme Builders 2026', 'Acme Builders Holdings 2026']);
    expect(body(acme).notice).toMatch(/possible matches/);
    expect(body(acme).payments[2].amount_dollars).toBeNull();
    expect((body(acme).payments[2].source as { as_of: string }).as_of).toBe('2026-12-06T08:00:00Z');
    expect(rows(await call(db, { payee: 'Acm' }))).toEqual([]);
    expect(rows(await call(db, { min_dollars: 5000 }))).toEqual(['Zenith Co 2026', 'Acme Builders 2025', 'Acme Builders 2026']);
    expect(rows(await call(db, { payee: 'Acme', budget_year: 2026, min_dollars: 1 }))).toEqual(['Acme Builders 2026']);
  });

  it('sorts newest year first, then biggest', async () => {
    expect(rows(await call(await dbWith(PAYMENTS), { sort: 'newest' }))).toEqual([
      'Zenith Co 2026',
      'Acme Builders 2026',
      'Example Refund 2026',
      'Acme Builders Holdings 2026',
      'Acme Builders 2025',
    ]);
  });

  it('pages with next_cursor in either sort', async () => {
    const db = await dbWith(PAYMENTS);
    const first = await call(db, { limit: 2 });
    expect(body(first).next_cursor).toBe('largest|900000|2');
    const second = await call(db, { limit: 2, cursor: body(first).next_cursor });
    expect(rows(second)).toEqual(['Acme Builders 2026', 'Example Refund 2026']);
    expect(body(second).next_cursor).toBe('largest|-5000|6');
    const third = await call(db, { limit: 2, cursor: body(second).next_cursor });
    expect(rows(third)).toEqual(['Acme Builders Holdings 2026']);
    expect(body(third).next_cursor).toBeNull();

    const newest = await call(db, { sort: 'newest', limit: 3 });
    expect(body(newest).next_cursor).toBe('newest|2026|-5000|6');
    const rest = await call(db, { sort: 'newest', cursor: body(newest).next_cursor });
    expect(rows(rest)).toEqual(['Acme Builders Holdings 2026', 'Acme Builders 2025']);
  });

  it('refuses a bad or other-sort cursor, a payee with no letters and bad input', async () => {
    const db = await dbWith([]);
    const badCursor = 'cursor is not a next_cursor from this tool with this sort';
    expect(errorText(await call(db, { cursor: 'page 2' }))).toBe(badCursor);
    expect(errorText(await call(db, { sort: 'newest', cursor: 'largest|900000|2' }))).toBe(badCursor);
    expect(errorText(await call(db, { payee: '--' }))).toBe('payee has no letters or digits');
    expect((await call(db, { budget_year: 1999 })).isError).toBe(true);
    expect((await call(db, { sort: 'oldest' })).isError).toBe(true);
    expect((await call(db, { limit: 101 })).isError).toBe(true);
  });

  it('reports a database error as a tool error', async () => {
    const result = await call(failingDb(new Error('D1 unavailable')), {});
    expect(result.isError).toBe(true);
    expect(errorText(result)).toBe('The database could not answer; try again shortly.');
  });
});
