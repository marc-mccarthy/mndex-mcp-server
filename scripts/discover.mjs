import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PROMPT_PATH = join(ROOT, 'docs/discovery-prompt.md');
const PROGRESS_PATH = join(ROOT, 'docs/progress.md');
export const MAX_STALLS = 3;
export const DONE_MARK = 'DISCOVERY COMPLETE';

// Everything else is refused in a headless session, which cannot ask.
export const ALLOWED_TOOLS = [
  'Read',
  'Write',
  'Edit',
  'Glob',
  'Grep',
  'WebFetch',
  'WebSearch',
  'mcp__parallel-search',
  'mcp__playwright',
  'Bash(pnpm capture:*)',
  'Bash(playwright-cli:*)',
  'Bash(curl:*)',
  'Bash(mkdir:*)',
  'Bash(ls:*)',
  'Bash(git status:*)',
  'Bash(git add:*)',
  'Bash(git commit:*)',
];

const SESSION_NOTE =
  'This is an unattended session started by `pnpm discover`; nobody can answer questions. Resume from docs/progress.md, work one source at a time, and when your context gets long, finish the source, commit and exit.';

export function isComplete(progress) {
  return progress.split('\n').some((line) => line.trim() === DONE_MARK);
}

export function claudeArgs(prompt) {
  return ['-p', `${prompt}\n\n${SESSION_NOTE}`, '--permission-mode', 'acceptEdits', '--allowedTools', ...ALLOWED_TOOLS];
}

// A session that leaves docs/progress.md unchanged made no progress; three in a row stop the loop.
export function nextStalls(stalls, before, after) {
  return before === after ? stalls + 1 : 0;
}

function main() {
  const prompt = readFileSync(PROMPT_PATH, 'utf8');
  let stalls = 0;
  for (let session = 1; ; session++) {
    const before = readFileSync(PROGRESS_PATH, 'utf8');
    if (isComplete(before)) {
      console.error(`discover: ${DONE_MARK} is in docs/progress.md; nothing left to do`);
      return;
    }
    console.error(`discover: starting session ${session}`);
    const result = spawnSync('claude', claudeArgs(prompt), { cwd: ROOT, stdio: 'inherit' });
    if (result.error) throw new Error(`could not run claude: ${result.error.message}`);
    if (result.status !== 0) throw new Error(`session ${session} exited with ${result.status ?? result.signal}`);
    stalls = nextStalls(stalls, before, readFileSync(PROGRESS_PATH, 'utf8'));
    if (stalls >= MAX_STALLS) throw new Error(`${MAX_STALLS} sessions in a row left docs/progress.md unchanged; stopping`);
  }
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    console.error(`discover: ${error.message}`);
    process.exit(1);
  }
}
