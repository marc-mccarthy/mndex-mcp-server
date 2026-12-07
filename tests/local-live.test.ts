import { describe, expect, it } from 'vitest';
import { LIVE_USER_AGENT, liveConfig, shorten, sourceResults, untriedSources } from '../scripts/local-live.mjs';

describe('liveConfig', () => {
  it('is the local config with a browser-style identifier and a one-second per-host delay', () => {
    const config = liveConfig('/repo');
    expect(config.name).toBe('mndex-live');
    expect(config.vars.SOURCE_USER_AGENT).toBe(LIVE_USER_AGENT);
    expect(LIVE_USER_AGENT).toMatch(/^Mozilla\/5\.0 \(compatible; MNdex/);
    expect(LIVE_USER_AGENT).not.toMatch(/@|mailto/);
    expect(config.vars.SOURCE_REQUEST_DELAY_MS).toBe('1000');
    expect(config.main).toBe('/repo/src/worker.ts');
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
      { source_id: 'done', last_success_at: '2026-12-07T10:00:00Z', last_error: null },
      { source_id: 'resuming', last_success_at: null, last_error: null },
      { source_id: 'broken', last_success_at: '2026-12-07T10:00:00Z', last_error: 'HTTP 403' },
    ];
    const results = sourceResults(['done', 'resuming', 'broken', 'never'], states, new Map([['done', 12]]));
    expect(results).toEqual([
      { id: 'done', result: 'ok', rows: 12, error: null },
      { id: 'resuming', result: 'partial', rows: 0, error: null },
      { id: 'broken', result: 'error', rows: 0, error: 'HTTP 403' },
      { id: 'never', result: 'not run', rows: 0, error: null },
    ]);
  });
});

describe('shorten', () => {
  it('keeps one line and cuts long text', () => {
    expect(shorten('a\n  b')).toBe('a b');
    expect(shorten('x'.repeat(20), 10)).toHaveLength(10);
  });
});
