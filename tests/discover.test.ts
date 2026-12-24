import { describe, expect, it } from 'vitest';
import {
  AGENTS,
  ALLOWED_TOOLS,
  claudeArgs,
  DONE_MARK,
  describeEvent,
  isComplete,
  nextStalls,
  requestDelayMs,
  sessionEnv,
} from '../scripts/discover.mjs';

describe('describeEvent', () => {
  const assistant = (content: unknown[], parent: string | null = null) =>
    JSON.stringify({ type: 'assistant', parent_tool_use_id: parent, message: { content } });

  it('shows each tool call with its main argument, indenting subagent calls', () => {
    expect(describeEvent(assistant([{ type: 'tool_use', name: 'Bash', input: { command: 'pnpm capture x  https://a' } }]))).toBe(
      '→ Bash pnpm capture x https://a',
    );
    expect(describeEvent(assistant([{ type: 'tool_use', name: 'Read', input: { file_path: 'src/a.ts' } }], 'toolu_1'))).toBe(
      '    → Read src/a.ts',
    );
    expect(describeEvent(assistant([{ type: 'tool_use', name: 'TodoWrite', input: { todos: [] } }]))).toBe('→ TodoWrite');
  });

  it('shows the first line of text, shortened, and skips thinking', () => {
    expect(describeEvent(assistant([{ type: 'text', text: 'Capturing Dakota.\nMore detail.' }]))).toBe('Capturing Dakota.');
    expect(describeEvent(assistant([{ type: 'text', text: 'x'.repeat(300) }]))).toHaveLength(200);
    expect(describeEvent(assistant([{ type: 'thinking', thinking: 'hmm' }]))).toBeNull();
  });

  it('shows the session result and hides other events', () => {
    const result = JSON.stringify({ type: 'result', subtype: 'success', num_turns: 4, result: 'Summary.' });
    expect(describeEvent(result)).toBe('session finished (success, 4 turns)\nSummary.');
    expect(describeEvent(JSON.stringify({ type: 'system', subtype: 'init' }))).toBeNull();
    expect(describeEvent(JSON.stringify({ type: 'user', message: { content: [] } }))).toBeNull();
  });

  it('passes a line that is not JSON through unchanged', () => {
    expect(describeEvent('plain text')).toBe('plain text');
  });
});

describe('requestDelayMs', () => {
  it('reads a whole number from the app.prod.env line', () => {
    expect(requestDelayMs('# Discovery\nDISCOVERY_REQUEST_DELAY_MS="300"\n')).toBe(300);
    expect(requestDelayMs('DISCOVERY_REQUEST_DELAY_MS=0')).toBe(0);
  });

  it('fails clearly when the line is missing or not a whole number of 0 or more', () => {
    expect(() => requestDelayMs('OTHER="1"')).toThrow('app.prod.env has no DISCOVERY_REQUEST_DELAY_MS line');
    for (const bad of ['""', '"-5"', '"1.5"', '"op://MNdex/MNdex/delay"']) {
      expect(() => requestDelayMs(`DISCOVERY_REQUEST_DELAY_MS=${bad}`)).toThrow('must be a whole number of 0 or more');
    }
  });
});

describe('isComplete', () => {
  it('needs the mark alone on a line', () => {
    expect(isComplete(`PART 3 COMPLETE\n${DONE_MARK}\n`)).toBe(true);
    expect(isComplete(`  ${DONE_MARK}  `)).toBe(true);
    expect(isComplete(`not yet ${DONE_MARK}`)).toBe(false);
    expect(isComplete('PART 0 COMPLETE')).toBe(false);
    expect(isComplete('PART 3 COMPLETE')).toBe(false);
  });
});

describe('claudeArgs', () => {
  it('runs one headless session with the prompt, the verifier agent and the allowed tools', () => {
    const args = claudeArgs('PROMPT', 300);
    expect(args[0]).toBe('-p');
    expect(args[1]).toMatch(/^PROMPT\n\nThis is an unattended session started by `pnpm discover`/);
    expect(args[1]).toContain('Never ask and never wait');
    expect(args[1]).toContain('Wait 300 ms between two requests to the same host.');
    expect(args.slice(2, 10)).toEqual([
      '--output-format',
      'stream-json',
      '--verbose',
      '--permission-mode',
      'acceptEdits',
      '--setting-sources',
      'project,local',
      '--agents',
    ]);
    expect(JSON.parse(args[10])).toEqual(AGENTS);
    expect(args[11]).toBe('--allowedTools');
    expect(args.slice(12)).toEqual([...ALLOWED_TOOLS]);
  });

  it('allows the capture, check, verify and commit tools but never push, deploy or install', () => {
    for (const tool of ['Agent', 'Bash(pnpm capture:*)', 'Bash(pnpm test:*)', 'Bash(git revert:*)', 'Bash(sleep:*)']) {
      expect(ALLOWED_TOOLS).toContain(tool);
    }
  });

  it('allows the colon scripts by exact name, since a `:*` prefix rule does not match them', () => {
    for (const tool of ['Bash(pnpm typecheck:tests)', 'Bash(pnpm test:coverage)', 'Bash(pnpm local:smoke)']) {
      expect(ALLOWED_TOOLS).toContain(tool);
    }
    expect(ALLOWED_TOOLS.some((tool) => /push|deploy|install|worker:|op /.test(tool))).toBe(false);
  });
});

describe('AGENTS', () => {
  it('defines one read-only Sonnet verifier that returns a verdict', () => {
    expect(Object.keys(AGENTS)).toEqual(['verifier']);
    expect(AGENTS.verifier.model).toBe('sonnet');
    expect(AGENTS.verifier.tools).not.toContain('Edit');
    expect(AGENTS.verifier.tools).not.toContain('Write');
    expect(AGENTS.verifier.prompt).toContain('VERDICT: PASS');
  });
});

describe('sessionEnv', () => {
  it('drops only the forced subagent model and the API key', () => {
    expect(sessionEnv({ PATH: '/bin', CLAUDE_CODE_SUBAGENT_MODEL_FORCE: 'opus', ANTHROPIC_API_KEY: 'key' })).toEqual({ PATH: '/bin' });
  });
});

describe('nextStalls', () => {
  it('counts sessions that leave progress unchanged and resets on progress', () => {
    expect(nextStalls(0, 'a', 'a')).toBe(1);
    expect(nextStalls(2, 'a', 'a')).toBe(3);
    expect(nextStalls(2, 'a', 'b')).toBe(0);
  });
});
