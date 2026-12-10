import { describe, expect, it } from 'vitest';
import {
  ANSWER_LIMIT,
  answerText,
  caseRecord,
  countRecords,
  type EvalRecord,
  evalUrl,
  resolveArgs,
  runChecks,
  scrub,
  summarize,
} from '../scripts/eval.mjs';

describe('evalUrl', () => {
  it('takes an https /mcp URL, or http only on loopback', () => {
    expect(evalUrl(' https://mndex.example/mcp ').href).toBe('https://mndex.example/mcp');
    expect(evalUrl('http://127.0.0.1:8787/mcp').href).toBe('http://127.0.0.1:8787/mcp');
    expect(evalUrl('http://localhost:8787/mcp').href).toBe('http://localhost:8787/mcp');
  });

  it('refuses an empty value or one that is not a URL', () => {
    expect(() => evalUrl(undefined)).toThrow('MCP_URL is empty');
    expect(() => evalUrl('mndex.example/mcp')).toThrow('MCP_URL is not a URL: "mndex.example/mcp"');
  });

  it('refuses remote http, other paths, path keys, query strings and credentials', () => {
    for (const url of [
      'http://mndex.example/mcp',
      'https://mndex.example/',
      'https://mndex.example/mcp/k/mndex_secret',
      'https://mndex.example/mcp?key=x',
      'https://user:pass@mndex.example/mcp',
    ]) {
      expect(() => evalUrl(url)).toThrow('MCP_URL must be an https:// URL ending in /mcp');
    }
  });
});

describe('resolveArgs', () => {
  const answers = new Map([
    ['q009', JSON.stringify({ bids: [], next_cursor: '2026-12-07T18:56:31Z|346' })],
    ['q201', JSON.stringify({ added: { id: 7, kind: 'license_number' } })],
    ['q300', JSON.stringify({ bids: [], next_cursor: null })],
    ['q301', 'watch_add failed: not JSON'],
  ]);

  it('replaces each $from reference with the value at its path in the earlier answer', () => {
    const args = {
      limit: 5,
      cursor: { $from: 'q009', path: 'next_cursor' },
      id: { $from: 'q201', path: 'added.id' },
    };
    expect(resolveArgs(args, answers)).toEqual({ limit: 5, cursor: '2026-12-07T18:56:31Z|346', id: 7 });
  });

  it('passes plain args through, objects included, and treats no args as none', () => {
    expect(resolveArgs({ filter: { city: 'Blaine' } }, answers)).toEqual({ filter: { city: 'Blaine' } });
    expect(resolveArgs(undefined, answers)).toEqual({});
  });

  it('refuses a case that has not run, a missing or null value, and an answer that is not JSON', () => {
    expect(() => resolveArgs({ cursor: { $from: 'q999', path: 'next_cursor' } }, answers)).toThrow(
      'cursor: case q999 has not run before this one',
    );
    expect(() => resolveArgs({ id: { $from: 'q201', path: 'added.nope' } }, answers)).toThrow("id: q201's answer has no added.nope");
    expect(() => resolveArgs({ cursor: { $from: 'q300', path: 'next_cursor' } }, answers)).toThrow(
      "cursor: q300's answer has no next_cursor",
    );
    expect(() => resolveArgs({ id: { $from: 'q301', path: 'added.id' } }, answers)).toThrow("id: q301's answer has no added.id");
  });
});

describe('countRecords', () => {
  it('counts a list answer by its entries', () => {
    expect(countRecords(JSON.stringify({ notice: 'n', bids: [{}, {}, {}], next_cursor: 'x' }), false)).toBe(3);
    expect(countRecords(JSON.stringify({ alerts: [], items_pending: 0 }), false)).toBe(0);
    expect(countRecords(JSON.stringify([1, 2]), false)).toBe(2);
  });

  it('adds up profile sections and top-level lists', () => {
    const profile = { notice: 'n', licenses: { items: [{}], more: false }, permits: { items: [{}, {}], more: true } };
    expect(countRecords(JSON.stringify(profile), false)).toBe(3);
    expect(countRecords(JSON.stringify({ schools: [{}], serving: { district: null } }), false)).toBe(1);
  });

  it('counts an object with no lists as one record', () => {
    expect(countRecords(JSON.stringify({ added: { id: 1 } }), false)).toBe(1);
    expect(countRecords(JSON.stringify({ webhook_url: null }), false)).toBe(1);
  });

  it('has no count for an error or an answer that is not a JSON object or list', () => {
    expect(countRecords(JSON.stringify({ bids: [{}] }), true)).toBeNull();
    expect(countRecords('plain text', false)).toBeNull();
    expect(countRecords('null', false)).toBeNull();
    expect(countRecords('3', false)).toBeNull();
  });
});

describe('runChecks', () => {
  it('passes when the error flag matches, the count is enough and every word appears in any case', () => {
    const result = runChecks(
      { error: false, min_results: 2, contains: ['sp811399', 'Watch_Item_Limit'] },
      { isError: false, count: 2, text: '{"value":"SP811399","watch_item_limit":2500}' },
    );
    expect(result).toEqual({ checks: { error: true, min_results: true, contains: true }, missing: [], pass: true });
  });

  it('fails each check on its own and lists the missing words', () => {
    const result = runChecks({ error: true, min_results: 1, contains: ['cursor', 'here'] }, { isError: false, count: 0, text: 'here' });
    expect(result).toEqual({ checks: { error: false, min_results: false, contains: false }, missing: ['cursor'], pass: false });
  });

  it('counts a null count as zero and treats missing expectations as no error, no minimum, no words', () => {
    expect(runChecks({ error: true, min_results: 0, contains: [] }, { isError: true, count: null, text: 'x' }).pass).toBe(true);
    expect(runChecks({}, { isError: false, count: null, text: '' }).pass).toBe(true);
    expect(runChecks({}, { isError: true, count: null, text: '' }).checks.error).toBe(false);
  });
});

describe('answerText', () => {
  it('joins the text parts and names any other part', () => {
    expect(answerText({ content: [{ type: 'text', text: 'a' }, { type: 'image' }, { type: 'text', text: 'b' }] })).toBe('a\n[image]\nb');
    expect(answerText({})).toBe('');
  });
});

describe('caseRecord', () => {
  const question = {
    id: 'q001',
    question: 'Is MNdex up?',
    tool: 'mndex_status',
    args: {},
    kind: 'lookup',
    expect: { error: false, min_results: 1, contains: ['ok'] },
  };

  it('records the case, its args as sent, the count, the checks and the whole answer', () => {
    const text = JSON.stringify({ database: 'ok', sources: [{}, {}] });
    expect(caseRecord(question, { args: { a: 1 }, isError: false, text, durationMs: 12 })).toEqual({
      id: 'q001',
      tool: 'mndex_status',
      kind: 'lookup',
      question: 'Is MNdex up?',
      args: { a: 1 },
      pass: true,
      checks: { error: true, min_results: true, contains: true },
      isError: false,
      count: 2,
      duration_ms: 12,
      answer: text,
    });
  });

  it('marks an answer cut at the limit, counted and checked on the whole text', () => {
    const text = JSON.stringify({ items: [{}], pad: 'x'.repeat(ANSWER_LIMIT), tail: 'ok' });
    const record = caseRecord(question, { args: {}, isError: false, text, durationMs: 1 });
    expect(record.answer).toHaveLength(ANSWER_LIMIT);
    expect(record).toMatchObject({ truncated: true, answer_length: text.length, count: 1, pass: true });
  });

  it('lists the missing words of a failed case', () => {
    const record = caseRecord(question, { args: {}, isError: true, text: 'eval: the call threw: fetch failed', durationMs: 1 });
    expect(record).toMatchObject({ pass: false, isError: true, count: null, missing: ['ok'] });
  });
});

describe('summarize', () => {
  const record = (tool: string, kind: string, pass: boolean) => ({ tool, kind, pass }) as EvalRecord;

  it('totals the run and groups it by tool and by kind', () => {
    const records = [record('a', 'search', true), record('a', 'error', false), record('b', 'search', true)];
    expect(summarize(records, 'http://127.0.0.1:8787/mcp', '2026-12-08T00:00:00.000Z')).toEqual({
      target: 'http://127.0.0.1:8787/mcp',
      date: '2026-12-08T00:00:00.000Z',
      total: 3,
      passed: 2,
      failed: 1,
      by_tool: { a: { total: 2, passed: 1, failed: 1 }, b: { total: 1, passed: 1, failed: 0 } },
      by_kind: { search: { total: 2, passed: 2, failed: 0 }, error: { total: 1, passed: 0, failed: 1 } },
    });
  });
});

describe('scrub', () => {
  it('replaces every copy of the key and leaves text alone without one', () => {
    expect(scrub('Bearer mndex_k and mndex_k', 'mndex_k')).toBe('Bearer [api key] and [api key]');
    expect(scrub('text', undefined)).toBe('text');
  });

  // mndex_alert_webhook shows a new signing secret once (q212); results files are committed.
  it('replaces a webhook signing secret', () => {
    expect(scrub('{"signing_secret":"whsec_0a1b2c3d"}', 'mndex_k')).toBe('{"signing_secret":"[signing secret]"}');
  });
});
