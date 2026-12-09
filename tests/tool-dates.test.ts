import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dateError } from '../src/tools/result.js';
import { ANONYMOUS, callTool } from './bid-rows.js';
import { createTestDb } from './d1.js';
import { LIVE_ENV, mockFetch } from './live.js';

const CASES: [string, Record<string, unknown>, string][] = [
  ['mndex_new_bids', { since: '2026-13-01' }, 'since is not a real date: 2026-13-01'],
  ['mndex_new_bids', { since: '2026-12-01T25:00:00Z' }, 'since is not a real date: 2026-12-01T25:00:00Z'],
  ['mndex_search_bids', { due_after: '2026-11-31' }, 'due_after is not a real date: 2026-11-31'],
  ['mndex_search_bids', { due_before: '2026-02-29' }, 'due_before is not a real date: 2026-02-29'],
  ['mndex_license_changes', { since: '2026-00-10' }, 'since is not a real date: 2026-00-10'],
  ['mndex_new_permits', { since: '2026-13-01' }, 'since is not a real date: 2026-13-01'],
  ['mndex_contract_awards_for', { since: '2026-04-31' }, 'since is not a real date: 2026-04-31'],
  ['mndex_contract_awards_for', { until: '2026-06-31' }, 'until is not a real date: 2026-06-31'],
  ['mndex_inspection_history', { name: 'Sample', since: '2026-09-31' }, 'since is not a real date: 2026-09-31'],
  ['mndex_state_contracts', { starts_since: '2026-13-01' }, 'starts_since is not a real date: 2026-13-01'],
  ['mndex_state_contracts', { starts_until: '2026-13-01' }, 'starts_until is not a real date: 2026-13-01'],
  ['mndex_state_contracts', { ends_since: '2026-13-01' }, 'ends_since is not a real date: 2026-13-01'],
  ['mndex_state_contracts', { ends_until: '2026-13-01' }, 'ends_until is not a real date: 2026-13-01'],
  ['mndex_new_business_licenses', { since: '2026-11-31' }, 'since is not a real date: 2026-11-31'],
  ['mndex_upcoming_meetings', { from: '2026-11-31' }, 'from is not a real date: 2026-11-31'],
  ['mndex_upcoming_meetings', { to: '2026-11-31' }, 'to is not a real date: 2026-11-31'],
  ['mndex_bill_hearings', { bill: 'HF1', from: '2026-11-31' }, 'from is not a real date: 2026-11-31'],
  ['mndex_road_construction', { from: '2026-11-31' }, 'from is not a real date: 2026-11-31'],
  ['mndex_road_construction', { to: '2026-11-31' }, 'to is not a real date: 2026-11-31'],
];

describe('dates the schema pattern lets through', () => {
  beforeEach(() => {
    mockFetch(() => {
      throw new Error('no source is asked for a refused date');
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each(CASES)('%s refuses %o', async (tool, args, message) => {
    const result = await callTool(createTestDb(), tool, args, async () => null, ANONYMOUS, LIVE_ENV);
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: message }]);
  });

  it('accepts real dates and UTC times, leap days included', () => {
    expect(dateError({ since: '2028-02-29', until: '2026-12-31T23:59:59Z', from: undefined })).toBeNull();
    expect(dateError({ since: '2027-02-29' })).toBe('since is not a real date: 2027-02-29');
  });
});
