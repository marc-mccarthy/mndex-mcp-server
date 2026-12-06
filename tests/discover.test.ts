import { describe, expect, it } from 'vitest';
import { AGENTS, ALLOWED_TOOLS, claudeArgs, DONE_MARK, isComplete, nextStalls, requestDelayMs, sessionEnv } from '../scripts/discover.mjs';

describe('requestDelayMs', () => {
  it('reads a whole number from the app.env line', () => {
    expect(requestDelayMs('# Discovery\nDISCOVERY_REQUEST_DELAY_MS="300"\n')).toBe(300);
    expect(requestDelayMs('DISCOVERY_REQUEST_DELAY_MS=0')).toBe(0);
  });

  it('fails clearly when the line is missing or not a whole number of 0 or more', () => {
    expect(() => requestDelayMs('OTHER="1"')).toThrow('app.env has no DISCOVERY_REQUEST_DELAY_MS line');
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
    expect(args.slice(2, 7)).toEqual(['--permission-mode', 'acceptEdits', '--setting-sources', 'project,local', '--agents']);
    expect(JSON.parse(args[7])).toEqual(AGENTS);
    expect(args[8]).toBe('--allowedTools');
    expect(args.slice(9)).toEqual([...ALLOWED_TOOLS]);
  });

  it('allows the capture, check, verify and commit tools but never push, deploy or install', () => {
    for (const tool of ['Agent', 'Bash(pnpm capture:*)', 'Bash(pnpm test:*)', 'Bash(git revert:*)', 'Bash(sleep:*)']) {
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
