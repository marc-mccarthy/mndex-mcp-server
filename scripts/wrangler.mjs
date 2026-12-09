import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { constants } from 'node:os';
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
  'OAUTH_KV_NAMESPACE_ID',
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

// Uploaded as Worker secrets, never as vars: wrangler prints a var's value in its binding table, and op run masks only a whole match.
export const WORKER_SECRETS = ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'];

// Hourly: each tick runs the sources whose own schedule is due (src/ingest/scheduler.ts).
export const INGEST_CRON = '0 * * * *';

// The Durable Object each tick runs in (src/ingest/runner.ts). `exports` declares a new SQLite-backed class; wrangler
// refuses it together with the legacy `migrations` array.
export const INGEST_RUNNER = {
  durable_objects: { bindings: [{ name: 'INGEST_RUNNER', class_name: 'IngestRunner' }] },
  exports: { IngestRunner: { type: 'durable-object', storage: 'sqlite' } },
};

// A tick hit the default 30 s CPU limit; 5 minutes is the most Durable Objects allow.
const CPU_MS = 300_000;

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
    // Absolute: wrangler reads migrations_dir relative to the built config in .wrangler/.
    d1_databases: [
      { binding: 'DB', database_name: env.D1_DATABASE_NAME, database_id: env.D1_DATABASE_ID, migrations_dir: join(root, 'migrations') },
    ],
    kv_namespaces: [{ binding: 'OAUTH_KV', id: env.OAUTH_KV_NAMESPACE_ID }],
    ...INGEST_RUNNER,
    limits: { cpu_ms: CPU_MS },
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
  const emailFrom = env.EMAIL_FROM?.trim();
  if (emailFrom) {
    config.send_email = [{ name: 'EMAIL' }];
    config.vars.EMAIL_FROM = emailFrom;
  }
  if (env.CUSTOM_DOMAIN?.trim()) config.routes = [{ pattern: env.CUSTOM_DOMAIN.trim(), custom_domain: true }];
  return config;
}

export const PROD_DATA_PORT = 8788;

// Local Worker code on the production D1 (a remote binding); email stays off so a local run never mails customers.
// wrangler dev always serves /cdn-cgi/local/scheduled, so the ingest is switched off in the Worker itself, not only
// by dropping the Cron Trigger: local loader code must never write production rows or push customer webhooks. The
// ingest runner binding goes too, so even a scheduled tick that got past the switch would have nothing to call.
export function prodDataConfig(config) {
  const { send_email: _email, triggers: _triggers, durable_objects: _runner, ...rest } = config;
  const { EMAIL_FROM: _from, ...vars } = config.vars;
  return { ...rest, vars: { ...vars, MNDEX_INGEST: 'off' }, d1_databases: config.d1_databases.map((db) => ({ ...db, remote: true })) };
}

export function prodDataArgs(configPath) {
  return ['exec', 'wrangler', 'dev', '--config', configPath, '--ip', '127.0.0.1', '--port', String(PROD_DATA_PORT)];
}

export const PROD_DATA_WARNING = [
  'local:prod runs your local code against the PRODUCTION database.',
  'Anything a call writes there is real and cannot be undone: usage counts, signups, API keys, watch items.',
  `MCP endpoint: http://127.0.0.1:${PROD_DATA_PORT}/mcp (no Cron Trigger, and MNDEX_INGEST=off makes any scheduled tick load nothing).`,
].join('\n');

// Empty values (e.g. CLOUDFLARE_API_TOKEN locally) must not shadow `wrangler login`.
export function childEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([k, v]) => v && CHILD_ENV.test(k)));
}

// An empty secret is left out, so it neither uploads as empty nor replaces the one already on the Worker.
export function workerSecrets(env) {
  return Object.fromEntries(WORKER_SECRETS.filter((key) => env[key]?.trim()).map((key) => [key, env[key]]));
}

export function migrationsArgs(configPath) {
  return ['exec', 'wrangler', 'd1', 'migrations', 'apply', 'DB', '--remote', '--config', configPath];
}

export function devMigrationsArgs(configPath) {
  return ['exec', 'wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--config', configPath];
}

export function deployArgs(configPath, secretsPath) {
  const args = ['exec', 'wrangler', 'deploy', '--config', configPath];
  return secretsPath ? [...args, '--secrets-file', secretsPath] : args;
}

function fail(message) {
  console.error(`wrangler.mjs: ${message}`);
  process.exit(1);
}

// CI=true makes wrangler skip its confirmation prompt; at a terminal a "no" would exit 0 and the deploy would go on.
function migrate(configPath) {
  const result = spawnSync('pnpm', migrationsArgs(configPath), { stdio: 'inherit', env: { ...childEnv(process.env), CI: 'true' } });
  if (result.error) throw new Error(`could not run pnpm exec wrangler: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`D1 migrations failed (exit ${result.status ?? 'none'}); not deploying`);
}

// A new local D1 has no tables; local migrations never touch the remote database.
function migrateLocal(configPath) {
  const result = spawnSync('pnpm', devMigrationsArgs(configPath), { stdio: 'inherit', env: { ...childEnv(process.env), CI: 'true' } });
  if (result.error) throw new Error(`could not run pnpm exec wrangler: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`local D1 migrations failed (exit ${result.status ?? 'none'})`);
}

// The secrets live in a private file only for the length of the wrangler call. One left by a killed run goes first:
// writeFileSync keeps an existing file's mode, so it would not be made private again.
function deploy(configPath) {
  const secretsPath = join(ROOT, '.wrangler/secrets.json');
  const removeSecrets = () => rmSync(secretsPath, { force: true });
  removeSecrets();
  migrate(configPath);
  // The exit listener covers every process.exit; a signal is caught so it cannot kill this process before the file is gone,
  // and is passed on to wrangler. A second signal kills wrangler outright.
  process.on('exit', removeSecrets);
  let wrangler;
  let interrupted;
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
      removeSecrets();
      if (interrupted) {
        wrangler?.kill('SIGKILL');
        console.error(`wrangler.mjs: ${signal} again; wrangler is killed and the secrets file is removed`);
        process.exit(128 + constants.signals[signal]);
      }
      interrupted = signal;
      console.error(`wrangler.mjs: ${signal}; stopping wrangler, send it again to force`);
      wrangler?.kill(signal);
    });
  }
  const secrets = workerSecrets(process.env);
  const skipped = WORKER_SECRETS.filter((key) => !(key in secrets));
  if (skipped.length) console.error(`wrangler.mjs: empty, not uploaded (the Worker keeps any earlier value): ${skipped.join(', ')}`);
  const hasSecrets = Object.keys(secrets).length > 0;
  if (hasSecrets) writeFileSync(secretsPath, JSON.stringify(secrets), { mode: 0o600 });
  wrangler = spawn('pnpm', deployArgs(configPath, hasSecrets ? secretsPath : undefined), { stdio: 'inherit', env: childEnv(process.env) });
  wrangler.on('error', (error) => fail(`could not run pnpm exec wrangler: ${error.message}`));
  wrangler.on('exit', (status, signal) => {
    removeSecrets();
    if (signal) console.error(`wrangler.mjs: wrangler was killed by ${signal}`);
    if (interrupted) {
      console.error(`wrangler.mjs: interrupted by ${interrupted}; the secrets file is removed`);
      process.exit(128 + constants.signals[interrupted]);
    }
    process.exit(status ?? 1);
  });
}

// workerd refuses jurisdictions, so a local scheduled tick runs the object without one; deploys keep the US.
export function devConfig(config) {
  return { ...config, vars: { ...config.vars, INGEST_JURISDICTION: 'none' } };
}

function main() {
  const mode = process.argv[2];
  if (mode !== 'deploy' && mode !== 'dev' && mode !== 'prod-data') {
    throw new Error('usage: node scripts/wrangler.mjs deploy|dev|prod-data');
  }
  const built = buildConfig(process.env);
  const config = mode === 'prod-data' ? prodDataConfig(built) : mode === 'dev' ? devConfig(built) : built;
  const configPath = join(ROOT, mode === 'prod-data' ? '.wrangler/prod-data.wrangler.json' : '.wrangler/app.wrangler.json');
  mkdirSync(dirname(configPath), { recursive: true });
  writeFileSync(configPath, JSON.stringify(config, null, 2));
  if (mode === 'deploy') return deploy(configPath);
  if (mode === 'prod-data') console.error(PROD_DATA_WARNING);
  if (mode === 'dev') migrateLocal(configPath);
  const args = mode === 'prod-data' ? prodDataArgs(configPath) : ['exec', 'wrangler', 'dev', '--config', configPath];
  const result = spawnSync('pnpm', args, { stdio: 'inherit', env: childEnv(process.env) });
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
