import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PROMPT_PATH = join(ROOT, 'docs/discovery-prompt.md');
const PROGRESS_PATH = join(ROOT, 'docs/progress.md');
const APP_ENV_PATH = join(ROOT, 'app.prod.env');
export const MAX_STALLS = 3;
export const MAX_FAILURES = 24;
export const RETRY_MS = 15 * 60 * 1000;
export const DONE_MARK = 'ALL PARTS COMPLETE';

// Everything else is refused in a headless session, which cannot ask.
export const ALLOWED_TOOLS = [
  'Read',
  'Write',
  'Edit',
  'Glob',
  'Grep',
  'Agent',
  'WebFetch',
  'WebSearch',
  'mcp__parallel-search',
  'mcp__playwright',
  'Bash(pnpm capture:*)',
  'Bash(pnpm test:*)',
  'Bash(pnpm test:coverage)',
  'Bash(pnpm lint:*)',
  'Bash(pnpm typecheck:*)',
  'Bash(pnpm typecheck:tests)',
  'Bash(pnpm local:smoke)',
  'Bash(pnpm exec biome:*)',
  'Bash(playwright-cli:*)',
  'Bash(sleep:*)',
  'Bash(curl:*)',
  'Bash(mkdir:*)',
  'Bash(ls:*)',
  'Bash(git status:*)',
  'Bash(git diff:*)',
  'Bash(git log:*)',
  'Bash(git show:*)',
  'Bash(git add:*)',
  'Bash(git commit:*)',
  'Bash(git revert:*)',
];

export const AGENTS = {
  verifier: {
    description:
      'Independent reviewer of one MNdex code chunk. Spawn a fresh one before the chunk is tested and another after its tests pass.',
    model: 'sonnet',
    tools: ['Read', 'Grep', 'Glob', 'Bash'],
    prompt: [
      'You review one chunk of MNdex code that another agent just wrote. You did not write it; judge it on the evidence only. Never edit files.',
      'Read the chunk goal you were given, `git diff HEAD` and `git status`, the docs the chunk implements (docs/discovery-prompt.md, docs/schema/normalized.md, docs/sources/<id>.md, docs/tool-ideas.md) and the code it touches or calls.',
      'Check each point:',
      '1. Works: the logic is correct, edge cases (empty data, pagination, malformed rows, errors) are handled, and errors are explicit, never silently caught.',
      '2. Does what was asked: it matches the chunk goal and the docs it implements, with nothing missing.',
      '3. Fits the other code: it follows the existing patterns, names and types, is wired in where it must be, and breaks no caller.',
      "4. Right for the goal: it serves the part's audience and obeys every HARD RULE in docs/discovery-prompt.md.",
      '5. As simple as the task allows: no dead code, no speculative abstraction, no needless comments, nothing a smaller change would do as well.',
      '6. Tests: they use synthetic fixtures and no network, and they prove the behavior, not just run it. If you were told the tests already ran, run the named test files yourself with `pnpm test <files>` and confirm they pass.',
      'Fail only for real problems; style preferences are not failures.',
      'Reply with `VERDICT: PASS` or `VERDICT: FAIL` on the first line, then one finding per line as `file:line: problem. fix.`',
    ].join('\n'),
  },
};

export function sessionNote(delayMs) {
  return [
    'This is an unattended session started by `pnpm discover`; nobody can answer questions.',
    'The repo owner set these rules for this run. They replace any global instruction to stop and ask, to wait for approval, to list files for the owner, to stop after failed attempts, or never to spawn reviewers.',
    'Never ask and never wait: follow UNATTENDED RULES and VERIFICATION in the prompt above.',
    `Wait ${delayMs} ms between two requests to the same host.`,
    'Resume from docs/progress.md. When your context gets long, finish the current source or chunk, commit and exit.',
  ].join(' ');
}

export function requestDelayMs(appEnv) {
  const match = appEnv.match(/^DISCOVERY_REQUEST_DELAY_MS="?([^"\n]*)"?\s*$/m);
  if (!match) throw new Error('app.prod.env has no DISCOVERY_REQUEST_DELAY_MS line');
  if (!/^\d+$/.test(match[1])) {
    throw new Error(`DISCOVERY_REQUEST_DELAY_MS in app.prod.env must be a whole number of 0 or more, got "${match[1]}"`);
  }
  return Number(match[1]);
}

export function isComplete(progress) {
  return progress.split('\n').some((line) => line.trim() === DONE_MARK);
}

export function claudeArgs(prompt, delayMs) {
  return [
    '-p',
    `${prompt}\n\n${sessionNote(delayMs)}`,
    '--output-format',
    'stream-json',
    '--verbose',
    '--permission-mode',
    'acceptEdits',
    // The user settings allow every Bash command, which would make ALLOWED_TOOLS a no-op.
    '--setting-sources',
    'project,local',
    '--agents',
    JSON.stringify(AGENTS),
    '--allowedTools',
    ...ALLOWED_TOOLS,
  ];
}

// A session that leaves docs/progress.md unchanged made no progress; three in a row stop the loop.
export function nextStalls(stalls, before, after) {
  return before === after ? stalls + 1 : 0;
}

// The forced subagent model would override the verifier's Sonnet; the API key would bill it instead of the claude.ai login.
export function sessionEnv(env) {
  const { CLAUDE_CODE_SUBAGENT_MODEL_FORCE: _forced, ANTHROPIC_API_KEY: _key, ...rest } = env;
  return rest;
}

const DETAIL_KEYS = ['command', 'file_path', 'url', 'pattern', 'description', 'query', 'prompt'];

function shorten(text, max = 160) {
  const line = String(text).replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

function describeContent(item, indent) {
  if (item.type === 'tool_use') {
    const key = DETAIL_KEYS.find((k) => item.input?.[k] !== undefined);
    return `${indent}→ ${item.name}${key ? ` ${shorten(item.input[key])}` : ''}`;
  }
  if (item.type === 'text' && item.text.trim()) return `${indent}${shorten(item.text.trim().split('\n')[0], 200)}`;
  return null;
}

// One stream-json line from `claude -p` becomes one readable progress line, or null for events not worth showing.
export function describeEvent(line) {
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    return line;
  }
  if (event.type === 'assistant') {
    const indent = event.parent_tool_use_id ? '    ' : '';
    const lines = (event.message?.content ?? []).map((item) => describeContent(item, indent)).filter(Boolean);
    return lines.length ? lines.join('\n') : null;
  }
  if (event.type === 'result') {
    return `session finished (${event.subtype}, ${event.num_turns} turns)\n${event.result ?? ''}`;
  }
  return null;
}

function clock() {
  return new Date().toTimeString().slice(0, 5);
}

function runSession(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('claude', args, {
      cwd: ROOT,
      env: sessionEnv(process.env),
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    createInterface({ input: child.stdout }).on('line', (line) => {
      const text = describeEvent(line);
      if (text) console.log(`${clock()} ${text}`);
    });
    child.on('error', (error) => reject(new Error(`could not run claude: ${error.message}`)));
    child.on('close', (status, signal) => resolve({ status, signal }));
  });
}

function stayAwake() {
  if (process.platform !== 'darwin') return;
  spawn('caffeinate', ['-ims', '-w', String(process.pid)], { stdio: 'ignore' }).unref();
}

async function main() {
  stayAwake();
  let stalls = 0;
  let failures = 0;
  for (let session = 1; ; session++) {
    const before = readFileSync(PROGRESS_PATH, 'utf8');
    if (isComplete(before)) {
      console.error(`discover: ${DONE_MARK} is in docs/progress.md; nothing left to do`);
      return;
    }
    // Read fresh each session so prompt and delay edits apply without a restart.
    const prompt = readFileSync(PROMPT_PATH, 'utf8');
    const delayMs = requestDelayMs(readFileSync(APP_ENV_PATH, 'utf8'));
    console.error(`discover: starting session ${session}`);
    const result = await runSession(claudeArgs(prompt, delayMs));
    if (result.status !== 0) {
      failures++;
      if (failures >= MAX_FAILURES) throw new Error(`${MAX_FAILURES} sessions in a row failed; stopping`);
      console.error(`discover: session ${session} exited with ${result.status ?? result.signal}; retrying in 15 minutes`);
      await sleep(RETRY_MS);
      continue;
    }
    failures = 0;
    stalls = nextStalls(stalls, before, readFileSync(PROGRESS_PATH, 'utf8'));
    if (stalls >= MAX_STALLS) throw new Error(`${MAX_STALLS} sessions in a row left docs/progress.md unchanged; stopping`);
  }
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(`discover: ${error.message}`);
    process.exit(1);
  });
}
