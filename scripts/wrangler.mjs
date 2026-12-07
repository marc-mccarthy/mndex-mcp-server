import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// Every field must be filled: wrangler deploy replaces the whole config, so an empty one would silently drop a setting.
export const CLOUDFLARE_SETTINGS = [
  'CLOUDFLARE_ACCOUNT_ID',
  'WORKER_NAME',
  'COMPATIBILITY_DATE',
  'COMPATIBILITY_FLAGS',
  'D1_DATABASE_NAME',
  'D1_DATABASE_ID',
  'WORKERS_DEV',
  'PREVIEW_URLS',
  'OBSERVABILITY_ENABLED',
  'OBSERVABILITY_HEAD_SAMPLING_RATE',
  'OBSERVABILITY_LOGS_PERSIST',
  'OBSERVABILITY_INVOCATION_LOGS',
  'OBSERVABILITY_TRACES_ENABLED',
  'SOURCE_REQUEST_DELAY_MS',
  'SOURCE_USER_AGENT',
];

// Hourly: each tick runs the sources whose own schedule is due (src/ingest/scheduler.ts).
export const INGEST_CRON = '0 * * * *';

const CHILD_ENV =
  /^(PATH|HOME|USER|LOGNAME|SHELL|TMPDIR|TERM|COLORTERM|LANG|LC_\w+|XDG_\w+|NODE_\w+|npm_\w+|PNPM_\w+|MISE_\w+|__MISE_\w+|WRANGLER_\w+|CLOUDFLARE_ACCOUNT_ID|CLOUDFLARE_API_TOKEN|HTTPS?_PROXY|NO_PROXY|CI)$/i;

function bool(env, key) {
  if (env[key] === 'true') return true;
  if (env[key] === 'false') return false;
  throw new Error(`${key} must be true or false, got "${env[key]}"`);
}

function delay(env, key) {
  const value = env[key].trim();
  if (!/^\d+$/.test(value)) throw new Error(`${key} must be a whole number of milliseconds, got "${env[key]}"`);
  return value;
}

function link(env, key) {
  const value = env[key]?.trim() ?? '';
  if (value && !value.startsWith('https://')) throw new Error(`${key} must be empty or an https:// URL, got "${env[key]}"`);
  return value;
}

function rate(env, key) {
  const n = Number(env[key]);
  if (!(n >= 0 && n <= 1)) throw new Error(`${key} must be a number from 0 to 1, got "${env[key]}"`);
  return n;
}

export function buildConfig(env, root = ROOT) {
  if (Object.values(env).some((v) => v?.startsWith('op://'))) {
    throw new Error('unresolved op:// reference; run through `op run --env-file=app.env` (pnpm worker:deploy or pnpm worker:dev)');
  }
  const missing = CLOUDFLARE_SETTINGS.filter((key) => !env[key]?.trim());
  if (missing.length) throw new Error(`empty in the MNdex 1Password item: ${missing.join(', ')}`);
  const config = {
    name: env.WORKER_NAME,
    account_id: env.CLOUDFLARE_ACCOUNT_ID,
    main: join(root, 'src/worker.ts'),
    compatibility_date: env.COMPATIBILITY_DATE,
    compatibility_flags: env.COMPATIBILITY_FLAGS.split(',')
      .map((f) => f.trim())
      .filter(Boolean),
    d1_databases: [{ binding: 'DB', database_name: env.D1_DATABASE_NAME, database_id: env.D1_DATABASE_ID }],
    triggers: { crons: [INGEST_CRON] },
    vars: {
      SOURCE_REQUEST_DELAY_MS: delay(env, 'SOURCE_REQUEST_DELAY_MS'),
      SOURCE_USER_AGENT: env.SOURCE_USER_AGENT.trim(),
      PRO_PAYMENT_LINK: link(env, 'PRO_PAYMENT_LINK'),
      BUSINESS_PAYMENT_LINK: link(env, 'BUSINESS_PAYMENT_LINK'),
    },
    workers_dev: bool(env, 'WORKERS_DEV'),
    preview_urls: bool(env, 'PREVIEW_URLS'),
    observability: {
      enabled: bool(env, 'OBSERVABILITY_ENABLED'),
      head_sampling_rate: rate(env, 'OBSERVABILITY_HEAD_SAMPLING_RATE'),
      logs: {
        enabled: bool(env, 'OBSERVABILITY_ENABLED'),
        head_sampling_rate: rate(env, 'OBSERVABILITY_HEAD_SAMPLING_RATE'),
        persist: bool(env, 'OBSERVABILITY_LOGS_PERSIST'),
        invocation_logs: bool(env, 'OBSERVABILITY_INVOCATION_LOGS'),
      },
      traces: { enabled: bool(env, 'OBSERVABILITY_TRACES_ENABLED') },
    },
  };
  if (env.CUSTOM_DOMAIN?.trim()) config.routes = [{ pattern: env.CUSTOM_DOMAIN.trim(), custom_domain: true }];
  return config;
}

// Empty values (e.g. CLOUDFLARE_API_TOKEN locally) must not shadow `wrangler login`.
export function childEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([k, v]) => v && CHILD_ENV.test(k)));
}

function main() {
  const mode = process.argv[2];
  if (mode !== 'deploy' && mode !== 'dev') throw new Error('usage: node scripts/wrangler.mjs deploy|dev');
  const config = buildConfig(process.env);
  const configPath = join(ROOT, '.wrangler/app.wrangler.json');
  mkdirSync(dirname(configPath), { recursive: true });
  writeFileSync(configPath, JSON.stringify(config, null, 2));
  const result = spawnSync('pnpm', ['exec', 'wrangler', mode, '--config', configPath], { stdio: 'inherit', env: childEnv(process.env) });
  if (result.error) throw new Error(`could not run pnpm exec wrangler: ${result.error.message}`);
  process.exit(result.status ?? 1);
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    console.error(`wrangler.mjs: ${error.message}`);
    process.exit(1);
  }
}
