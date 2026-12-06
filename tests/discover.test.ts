import { describe, expect, it } from 'vitest';
import { ALLOWED_TOOLS, claudeArgs, DONE_MARK, isComplete, nextStalls } from '../scripts/discover.mjs';

describe('isComplete', () => {
  it('needs the mark alone on a line', () => {
    expect(isComplete(`PART 3 COMPLETE\n${DONE_MARK}\n`)).toBe(true);
    expect(isComplete(`  ${DONE_MARK}  `)).toBe(true);
    expect(isComplete(`not yet ${DONE_MARK}`)).toBe(false);
    expect(isComplete('PART 0 COMPLETE')).toBe(false);
  });
});

describe('claudeArgs', () => {
  it('runs one headless session with the prompt and the allowed tools', () => {
    const args = claudeArgs('PROMPT');
    expect(args[0]).toBe('-p');
    expect(args[1]).toMatch(/^PROMPT\n\nThis is an unattended session started by `pnpm discover`/);
    expect(args.slice(2, 5)).toEqual(['--permission-mode', 'acceptEdits', '--allowedTools']);
    expect(args.slice(5)).toEqual([...ALLOWED_TOOLS]);
    expect(ALLOWED_TOOLS).toContain('Bash(pnpm capture:*)');
    expect(ALLOWED_TOOLS).toContain('Bash(playwright-cli:*)');
  });
});

describe('nextStalls', () => {
  it('counts sessions that leave progress unchanged and resets on progress', () => {
    expect(nextStalls(0, 'a', 'a')).toBe(1);
    expect(nextStalls(2, 'a', 'a')).toBe(3);
    expect(nextStalls(2, 'a', 'b')).toBe(0);
  });
});
