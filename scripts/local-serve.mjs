import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { liveConfig } from './local-live.mjs';
import { smokeEnv, wrangler } from './local-smoke.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SERVE_PORT = 8787;
export const SERVE_PERSIST = '.wrangler/local-live';

export function serveArgs(configPath, persist, port = SERVE_PORT) {
  return [
    'exec',
    'wrangler',
    'dev',
    '--local',
    '--persist-to',
    persist,
    '--config',
    configPath,
    '--ip',
    '127.0.0.1',
    '--port',
    String(port),
  ];
}

// The ingest is off: wrangler dev always serves /cdn-cgi/local/scheduled, and serving must never fetch the live sites.
export function serveConfig(root = ROOT) {
  const config = liveConfig(root);
  return { ...config, vars: { ...config.vars, MNDEX_INGEST: 'off' } };
}

export function connectHelp(port = SERVE_PORT) {
  const url = `http://127.0.0.1:${port}/mcp`;
  return [
    `MNdex is serving the data pnpm local:live loaded, at ${url}`,
    `Claude Code:    claude mcp add --transport http mndex-local ${url}`,
    `MCP Inspector:  pnpm dlx @modelcontextprotocol/inspector (Streamable HTTP, ${url})`,
    'No key: the Free limits apply (25 calls a day per caller). Stop with Ctrl+C.',
  ].join('\n');
}

function main() {
  const persist = join(ROOT, SERVE_PERSIST);
  if (!existsSync(persist)) throw new Error(`no local data in ${persist}; run pnpm local:live first`);
  const configPath = join(ROOT, '.wrangler/local-serve.wrangler.json');
  writeFileSync(configPath, JSON.stringify(serveConfig(), null, 2));
  // Brings an older local:live database up to the current schema before serving it.
  wrangler(['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', persist, '--config', configPath]);
  console.error(connectHelp());
  const result = spawnSync('pnpm', serveArgs(configPath, persist), { cwd: ROOT, stdio: 'inherit', env: smokeEnv() });
  if (result.error) throw new Error(`could not run pnpm exec wrangler: ${result.error.message}`);
  process.exit(result.status ?? 1);
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    console.error(`local-serve: ${error.message}`);
    process.exit(1);
  }
}
