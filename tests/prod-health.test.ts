import { describe, expect, it } from 'vitest';
import { healthProblems, healthReport, STALE_LOAD_HOURS } from '../scripts/prod-health.mjs';

const NOW = Date.parse('2026-12-17T09:00:00Z');
const healthy = { database: 'ok', last_load_at: '2026-12-16T11:00:00Z', sources: [{ source_id: 'dli-licenses', last_error: null }] };

describe('healthProblems', () => {
  it('finds nothing when the smoke test passes, the last load is recent and no source failed', () => {
    expect(healthProblems({ status: healthy }, NOW)).toEqual([]);
  });

  it('reports a failed smoke test, an unreadable or failing status, a stalled load and each failed source', () => {
    expect(healthProblems({ smokeError: 'a bad key is a 401: status 500', statusError: 'fetch failed', status: null }, NOW)).toEqual([
      'The production smoke test failed: a bad key is a 401: status 500',
      'mndex_status could not be read: fetch failed',
    ]);
    const stalled = {
      database: 'error',
      last_load_at: '2026-12-09T08:00:00Z',
      sources: [
        { source_id: 'minnetonka-bids', last_error: 'HTTP 403' },
        { source_id: 'dli-licenses', last_error: null },
      ],
    };
    expect(healthProblems({ status: stalled }, NOW)).toEqual([
      'mndex_status reports that the database does not answer.',
      'The scheduled load has not finished since 2026-12-09T08:00:00Z.',
      '`minnetonka-bids` failed its last load: HTTP 403',
    ]);
  });

  it('allows eight days since the last load, and flags a database with no load yet', () => {
    expect(STALE_LOAD_HOURS).toBe(192);
    expect(healthProblems({ status: { ...healthy, last_load_at: '2026-12-09T09:00:00Z' } }, NOW)).toEqual([]);
    expect(healthProblems({ status: { ...healthy, last_load_at: '2026-12-09T08:59:59Z' } }, NOW)).toEqual([
      'The scheduled load has not finished since 2026-12-09T08:59:59Z.',
    ]);
    expect(healthProblems({ status: { database: 'ok', last_load_at: null } }, NOW)).toEqual([
      'The scheduled load has not finished since the database was created.',
    ]);
  });
});

describe('healthReport', () => {
  it('lists the problems under a fixed heading, so an unchanged list gives the same text', () => {
    const report = healthReport(['one', 'two']);
    expect(report).toContain('\n- one\n- two\n');
    expect(report).toBe(healthReport(['one', 'two']));
    expect(healthReport([])).toBe('All production checks pass.\n');
  });
});
