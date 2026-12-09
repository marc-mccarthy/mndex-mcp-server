import { describe, expect, it } from 'vitest';
import { LIVE_USER_AGENT, liveConfig, onlySeedSql, onlySources, shorten, sourceResults, untriedSources } from '../scripts/local-live.mjs';
import { NEVER_DUE } from '../scripts/local-smoke.mjs';
import { INGEST_RUNNER } from '../scripts/wrangler.mjs';

describe('liveConfig', () => {
  it('is the local config with a browser-style identifier and a one-second per-host delay', () => {
    const config = liveConfig('/repo');
    expect(config.name).toBe('mndex-live');
    expect(config).toMatchObject(INGEST_RUNNER);
    expect(config.vars.SOURCE_USER_AGENT).toBe(LIVE_USER_AGENT);
    expect(LIVE_USER_AGENT).toMatch(/^Mozilla\/5\.0 \(compatible; MNdex/);
    expect(LIVE_USER_AGENT).not.toMatch(/@|mailto/);
    expect(config.vars.SOURCE_REQUEST_DELAY_MS).toBe('1000');
    expect(config.main).toBe('/repo/src/worker.ts');
  });
});

describe('onlySources', () => {
  it('is null without --only, else the named sources in source order', () => {
    expect(onlySources([], ['a', 'b'])).toBeNull();
    expect(onlySources(['--only', 'c,a'], ['a', 'b', 'c'])).toEqual(['a', 'c']);
  });

  it('refuses an empty list or an unknown source', () => {
    expect(() => onlySources(['--only'], ['a'])).toThrow('--only needs a comma-separated list of source ids');
    expect(() => onlySources(['--only', 'a,x,y'], ['a'])).toThrow('--only names unknown sources: x, y');
  });
});

describe('onlySeedSql', () => {
  it('makes every other source never due', () => {
    expect(onlySeedSql(['a', 'b', 'c'], ['b'])).toBe(
      `INSERT INTO ingest_state (source_id, next_due_at) VALUES\n  ('a', '${NEVER_DUE}'),\n  ('c', '${NEVER_DUE}');\n`,
    );
  });
});

describe('untriedSources', () => {
  it('lists the sources with no ingest_state row yet, in source order', () => {
    expect(untriedSources(['a', 'b', 'c'], [{ source_id: 'b' }])).toEqual(['a', 'c']);
    expect(untriedSources(['a'], [{ source_id: 'a' }])).toEqual([]);
  });
});

describe('sourceResults', () => {
  it('names each source ok, partial, error or not run, with its stored rows', () => {
    const states = [
      {
        source_id: 'done',
        last_success_at: '2026-12-07T10:00:00Z',
        last_error: null,
        rows_skipped: 2,
        last_warning: '2 skipped; the first: x',
      },
      { source_id: 'resuming', last_success_at: null, last_error: null },
      { source_id: 'broken', last_success_at: '2026-12-07T10:00:00Z', last_error: 'HTTP 403', rows_skipped: 0, last_warning: null },
    ];
    const results = sourceResults(['done', 'resuming', 'broken', 'never'], states, new Map([['done', 12]]));
    expect(results).toEqual([
      { id: 'done', result: 'ok', rows: 12, error: null, skipped: 2, warning: '2 skipped; the first: x' },
      { id: 'resuming', result: 'partial', rows: 0, error: null, skipped: 0, warning: null },
      { id: 'broken', result: 'error', rows: 0, error: 'HTTP 403', skipped: 0, warning: null },
      { id: 'never', result: 'not run', rows: 0, error: null, skipped: 0, warning: null },
    ]);
  });
});

describe('shorten', () => {
  it('keeps one line and cuts long text', () => {
    expect(shorten('a\n  b')).toBe('a b');
    expect(shorten('x'.repeat(20), 10)).toHaveLength(10);
  });
});
