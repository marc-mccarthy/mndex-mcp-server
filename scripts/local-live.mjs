import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { callJson, freePort, localConfig, mcpClient, NEVER_DUE, smokeEnv, sourceIds, waitUntilReady, wrangler } from './local-smoke.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const LIVE_USER_AGENT = 'Mozilla/5.0 (compatible; MNdex/1.0; local live check)';
export const MAX_TICKS = 60;
// A tick stops itself after 10 minutes; a reload of the local Worker can drop one without an answer.
const TICK_TIMEOUT_MS = 15 * 60 * 1000;
const MAX_FAILED_TICKS = 3;

export function liveConfig(root = ROOT) {
  const config = localConfig(root);
  return {
    ...config,
    name: 'mndex-live',
    vars: { ...config.vars, SOURCE_REQUEST_DELAY_MS: '1000', SOURCE_USER_AGENT: LIVE_USER_AGENT },
  };
}

// `--only a,b` runs just those sources, in their own database, so the full run's database stays as it was.
export function onlySources(args, ids) {
  const at = args.indexOf('--only');
  if (at === -1) return null;
  const only = (args[at + 1] ?? '').split(',').filter((id) => id !== '');
  if (only.length === 0) throw new Error('--only needs a comma-separated list of source ids');
  const unknown = only.filter((id) => !ids.includes(id));
  if (unknown.length > 0) throw new Error(`--only names unknown sources: ${unknown.join(', ')}`);
  return ids.filter((id) => only.includes(id));
}

// Every other source is never due, so the ticks run only the chosen ones.
export function onlySeedSql(ids, only) {
  const others = ids.filter((id) => !only.includes(id));
  return `INSERT INTO ingest_state (source_id, next_due_at) VALUES\n  ${others.map((id) => `('${id}', '${NEVER_DUE}')`).join(',\n  ')};\n`;
}

export function untriedSources(ids, states) {
  const tried = new Set(states.map((state) => state.source_id));
  return ids.filter((id) => !tried.has(id));
}

// ok: a full pass finished; partial: the first pass is still resuming from its cursor; error: the last run threw.
export function sourceResults(ids, states, rowCounts) {
  const byId = new Map(states.map((state) => [state.source_id, state]));
  return ids.map((id) => {
    const state = byId.get(id);
    const rows = rowCounts.get(id) ?? 0;
    if (state === undefined) return { id, result: 'not run', rows, error: null, skipped: 0, warning: null };
    const skips = { skipped: state.rows_skipped ?? 0, warning: state.last_warning ?? null };
    if (state.last_error) return { id, result: 'error', rows, error: state.last_error, ...skips };
    return { id, result: state.last_success_at ? 'ok' : 'partial', rows, error: null, ...skips };
  });
}

export function shorten(text, max = 110) {
  const line = String(text).replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

function getJson(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const request = get(url, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        body += chunk;
      });
      response.on('end', () => {
        if (response.statusCode !== 200) return reject(new Error(`${url} answered ${response.statusCode}: ${shorten(body)}`));
        try {
          resolve(JSON.parse(body));
        } catch {
          reject(new Error(`${url} did not answer JSON: ${shorten(body)}`));
        }
      });
    }).on('error', reject);
    request.setTimeout(timeoutMs, () => request.destroy(new Error(`no answer from ${url} in ${timeoutMs / 60000} minutes`)));
  });
}

function findSqlite(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findSqlite(path);
      if (found) return found;
    } else if (entry.name.endsWith('.sqlite') && !entry.name.startsWith('metadata')) return path;
  }
  return null;
}

function readDatabase(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'",
      )
      .all()
      .map((row) => row.name);
    const rowCounts = new Map();
    for (const table of tables) {
      const hasSource = db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = 'source_id'`).get();
      if (!hasSource) continue;
      for (const row of db.prepare(`SELECT source_id, COUNT(*) AS n FROM "${table}" GROUP BY source_id`).all()) {
        rowCounts.set(row.source_id, (rowCounts.get(row.source_id) ?? 0) + row.n);
      }
    }
    const bytes = new Map(
      db
        .prepare('SELECT name, SUM(pgsize) AS bytes FROM dbstat GROUP BY name')
        .all()
        .map((row) => [row.name, row.bytes]),
    );
    const sizes = tables
      .map((table) => {
        const rows = db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get().n;
        return { table, rows, bytes: bytes.get(table) ?? 0 };
      })
      .filter((size) => size.rows > 0)
      .sort((a, b) => b.bytes - a.bytes);
    return { rowCounts, sizes, totalBytes: [...bytes.values()].reduce((sum, n) => sum + n, 0) };
  } finally {
    db.close();
  }
}

function printReport(results, sizes, totalBytes) {
  console.log('\nsource results');
  for (const r of results) {
    console.log(`${r.result.padEnd(8)} ${r.id.padEnd(34)} ${String(r.rows).padStart(9)} rows${r.error ? `  ${shorten(r.error)}` : ''}`);
    if (r.warning) console.log(`${''.padEnd(44)}${shorten(r.warning)}`);
  }
  const count = (result) => results.filter((r) => r.result === result).length;
  console.log(
    `\n${count('ok')} ok, ${count('partial')} partial, ${count('error')} error, ${count('not run')} not run, of ${results.length}`,
  );
  console.log('\ntable sizes (rows, bytes, bytes per row)');
  for (const s of sizes) {
    console.log(
      `${s.table.padEnd(28)} ${String(s.rows).padStart(9)} ${String(s.bytes).padStart(12)} ${String(Math.round(s.bytes / s.rows)).padStart(6)}`,
    );
  }
  console.log(`database total ${totalBytes} bytes`);
}

async function main() {
  const allIds = sourceIds(readFileSync(join(ROOT, 'src/tools/sources.ts'), 'utf8'));
  const only = onlySources(process.argv.slice(2), allIds);
  const ids = only ?? allIds;
  const persist = join(ROOT, only === null ? '.wrangler/local-live' : '.wrangler/local-live-only');
  rmSync(persist, { recursive: true, force: true });
  mkdirSync(persist, { recursive: true });
  const configPath = join(ROOT, '.wrangler/local-live.wrangler.json');
  writeFileSync(configPath, JSON.stringify(liveConfig(), null, 2));
  const local = ['--local', '--persist-to', persist, '--config', configPath];
  let dev = null;
  let states = [];
  try {
    wrangler(['d1', 'migrations', 'apply', 'DB', ...local]);
    if (only !== null && only.length < allIds.length) {
      const seedPath = join(persist, 'only.sql');
      writeFileSync(seedPath, onlySeedSql(allIds, only));
      wrangler(['d1', 'execute', 'DB', ...local, '--file', seedPath]);
    }
    const port = await freePort();
    // Its own process group, so stopping it also stops the workerd process it starts.
    dev = spawn(
      'pnpm',
      ['exec', 'wrangler', 'dev', ...local, '--ip', '127.0.0.1', '--port', String(port), '--show-interactive-dev-session=false'],
      { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'], env: smokeEnv(), detached: true },
    );
    const base = `http://127.0.0.1:${port}/`;
    await waitUntilReady(base, dev);
    const client = await mcpClient(base);
    let failedTicks = 0;
    for (let tick = 1; tick <= MAX_TICKS; tick++) {
      const outcome = await getJson(new URL(`/cdn-cgi/local/scheduled?time=${Date.now()}&format=json`, base), TICK_TIMEOUT_MS).catch(
        (error) => ({ outcome: error.message }),
      );
      if (outcome?.outcome !== 'ok') {
        failedTicks++;
        console.error(`tick ${tick} did not finish (${failedTicks} of ${MAX_FAILED_TICKS} allowed): ${JSON.stringify(outcome)}`);
        if (failedTicks >= MAX_FAILED_TICKS) throw new Error(`${MAX_FAILED_TICKS} ticks did not finish; stopping`);
        continue;
      }
      failedTicks = 0;
      const status = await callJson(client, 'mndex_status', {});
      states = status.json?.sources ?? [];
      const left = untriedSources(ids, states);
      const errors = states.filter((state) => state.last_error).length;
      console.log(
        `${new Date().toTimeString().slice(0, 5)} tick ${tick}: ${ids.length - left.length} of ${ids.length} sources tried, ${errors} with errors`,
      );
      if (left.length === 0) break;
    }
    await client.close();
  } finally {
    if (dev?.pid !== undefined && dev.exitCode === null) process.kill(-dev.pid, 'SIGTERM');
  }
  await new Promise((resolve) => setTimeout(resolve, 2000));
  const sqlite = findSqlite(persist);
  if (sqlite === null) throw new Error(`no local D1 database found under ${persist}`);
  const { rowCounts, sizes, totalBytes } = readDatabase(sqlite);
  const results = sourceResults(ids, states, rowCounts);
  writeFileSync(join(persist, 'result.json'), JSON.stringify({ results, sizes, totalBytes }, null, 2));
  printReport(results, sizes, totalBytes);
  console.log(`\nfull result: ${join(persist, 'result.json')}; the database stays in ${persist} until the next run`);
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(`local-live: ${error.message}`);
    process.exit(1);
  });
}
