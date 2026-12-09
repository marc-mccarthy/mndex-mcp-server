import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { childEnv, INGEST_RUNNER } from './wrangler.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const NEVER_DUE = '9999-12-31T00:00:00Z';
export const SMOKE_LICENSE = 'SMOKE-0001';
export const SMOKE_PERMIT = 'SMOKE-PERMIT-1';
export const SMOKE_PERMIT_SOURCE = 'saint-paul-permits';
const OVER_ANY_LIMIT = 1_000_000_000;
const HOUR_MS = 60 * 60 * 1000;
const READY_MS = 60_000;

export function localConfig(root = ROOT) {
  return {
    name: 'mndex-local',
    main: join(root, 'src/worker.ts'),
    compatibility_date: '2026-11-01',
    // As in production; global_fetch_strictly_public turns on Client ID Metadata Documents (src/billing/oauth.ts).
    compatibility_flags: ['nodejs_compat', 'global_fetch_strictly_public'],
    d1_databases: [{ binding: 'DB', database_name: 'mndex-local', database_id: 'local', migrations_dir: join(root, 'migrations') }],
    kv_namespaces: [{ binding: 'OAUTH_KV', id: 'local' }],
    ...INGEST_RUNNER,
    vars: {
      SOURCE_REQUEST_DELAY_MS: '1000',
      SOURCE_USER_AGENT: 'MNdex local smoke test',
      PRO_PAYMENT_LINK: '',
      BUSINESS_PAYMENT_LINK: '',
      INGEST_JURISDICTION: 'none',
    },
  };
}

// The ids of SOURCE_INFO in src/tools/sources.ts, which must name every ingested source.
export function sourceIds(sourcesTs) {
  const block = /SOURCE_INFO[^=]*=\s*\{([\s\S]*?)\n\};/.exec(sourcesTs);
  if (block === null) throw new Error('SOURCE_INFO not found in src/tools/sources.ts');
  return [...block[1].matchAll(/^ {2}'?([a-z0-9-]+)'?: \{/gm)].map((match) => match[1]);
}

export const hashKey = (key) => createHash('sha256').update(key).digest('hex');

const isoSeconds = (date) => date.toISOString().replace(/\.\d{3}Z$/, 'Z');
const sql = (value) => `'${String(value).replaceAll("'", "''")}'`;
const rows = (values) => values.map((row) => `(${row.map(sql).join(', ')})`).join(',\n  ');

// Every source is never due, so the tick fetches nothing; the permit is stamped later than the watch item is added.
export function seedSql({ sources, proKey, freeKey, now, permitAt }) {
  const at = isoSeconds(now);
  return `INSERT INTO ingest_state (source_id, next_due_at) VALUES
  ${rows(sources.map((id) => [id, NEVER_DUE]))};
INSERT INTO customers (id, email, plan, created_at, updated_at) VALUES
  ${rows([
    [1, 'pro@smoke.test', 'pro', at, at],
    [2, 'free@smoke.test', 'free', at, at],
  ])};
INSERT INTO api_keys (customer_id, key_hash, key_prefix, created_at) VALUES
  ${rows([
    [1, hashKey(proKey), proKey.slice(0, 12), at],
    [2, hashKey(freeKey), freeKey.slice(0, 12), at],
  ])};
INSERT INTO usage (subject, day, calls) VALUES (${sql('customer:2')}, ${sql(at.slice(0, 10))}, ${OVER_ANY_LIMIT});
INSERT INTO permits (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at, permit_number, status,
  city_name, contractor_license_number) VALUES
  ${rows([[SMOKE_PERMIT_SOURCE, 'smoke-1', permitAt, 'smoke', permitAt, permitAt, SMOKE_PERMIT, 'issued', 'Saint Paul', SMOKE_LICENSE]])};
`;
}

export function smokeEnv() {
  const {
    CLOUDFLARE_ACCOUNT_ID: _account,
    CLOUDFLARE_API_TOKEN: _token,
    ...env
  } = childEnv({ ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' });
  return env;
}

export function wrangler(args) {
  const result = spawnSync('pnpm', ['exec', 'wrangler', ...args], { cwd: ROOT, stdio: 'inherit', env: smokeEnv() });
  if (result.error) throw new Error(`could not run pnpm exec wrangler: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`wrangler ${args.slice(0, 3).join(' ')} exited with ${result.status}`);
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

export async function waitUntilReady(base, dev) {
  const deadline = Date.now() + READY_MS;
  while (Date.now() < deadline) {
    if (dev.exitCode !== null) throw new Error(`wrangler dev exited with ${dev.exitCode}`);
    const ok = await fetch(base).then(
      (response) => response.ok,
      () => false,
    );
    if (ok) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`wrangler dev did not answer at ${base} within ${READY_MS / 1000} seconds`);
}

function check(name, condition, detail) {
  if (!condition) throw new Error(`${name}: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
  console.log(`ok - ${name}`);
}

export async function mcpClient(base, key) {
  const client = new Client({ name: 'mndex-local-smoke', version: '0.0.0' });
  const headers = key === undefined ? {} : { Authorization: `Bearer ${key}` };
  await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', base), { requestInit: { headers } }));
  return client;
}

export async function callJson(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  const text = result.content?.[0]?.text ?? '';
  return { isError: result.isError === true, text, json: result.isError ? null : JSON.parse(text) };
}

async function oauthChecks(base) {
  const resource = new URL('/oauth/mcp', base).href;
  const metadata = await fetch(new URL('/.well-known/oauth-protected-resource/oauth/mcp', base));
  const document = await metadata.json().catch(() => null);
  check(
    'the /oauth/mcp metadata names its authorization server',
    metadata.ok && document?.resource === resource && document?.authorization_servers?.[0] === new URL(base).origin,
    document ?? `status ${metadata.status}`,
  );
  const challenge = await fetch(resource, { method: 'POST' });
  check(
    '/oauth/mcp without a token is a 401 challenge',
    challenge.status === 401 && (challenge.headers.get('WWW-Authenticate') ?? '').includes('resource_metadata='),
    `status ${challenge.status}`,
  );
  const registration = await fetch(new URL('/oauth/register', base), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'MNdex local smoke',
      redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
      token_endpoint_auth_method: 'none',
    }),
  });
  const client = await registration.json().catch(() => null);
  check(
    '/oauth/register accepts a dynamic registration',
    registration.status === 201 && typeof client?.client_id === 'string',
    client ?? `status ${registration.status}`,
  );
  await cimdChecks(base);
}

// A .invalid host never resolves, so the metadata document fetch fails without depending on any outside server.
async function cimdChecks(base) {
  const discovery = await fetch(new URL('/.well-known/oauth-authorization-server', base));
  const server = await discovery.json().catch(() => null);
  check(
    'the authorization server offers Client ID Metadata Documents',
    server?.client_id_metadata_document_supported === true,
    server ?? `status ${discovery.status}`,
  );
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: 'https://client.invalid/oauth/metadata.json',
    redirect_uri: 'https://client.invalid/callback',
    code_challenge: 'x'.repeat(43),
    code_challenge_method: 'S256',
  });
  const page = await fetch(new URL(`/oauth/authorize?${query}`, base));
  const html = await page.text();
  check(
    'a metadata document that cannot be fetched is a local error page',
    page.status === 400 && html.includes('This app could not be verified.'),
    `status ${page.status}`,
  );
}

async function runChecks(base, keys, tickMs) {
  const home = await fetch(base);
  check('GET / serves the home page', home.ok && (await home.text()).includes('MNdex'), `status ${home.status}`);
  const badKey = await fetch(new URL('/mcp', base), { method: 'POST', headers: { Authorization: 'Bearer mndex_wrong' } });
  check('a bad key is a 401', badKey.status === 401, `status ${badKey.status}`);
  await oauthChecks(base);

  const anonymous = await mcpClient(base);
  const { tools } = await anonymous.listTools();
  const names = tools.map((tool) => tool.name);
  check(
    'tools/list names the read and watch tools',
    ['mndex_status', 'mndex_lookup_license', 'mndex_alerts'].every((n) => names.includes(n)),
    names,
  );
  const lookup = await callJson(anonymous, 'mndex_lookup_license', { license_number: SMOKE_LICENSE });
  check('a Free call without a key answers', !lookup.isError, lookup.text);

  const free = await mcpClient(base, keys.free);
  const overLimit = await callJson(free, 'mndex_lookup_license', { license_number: SMOKE_LICENSE });
  check(
    'a call over the daily limit is a tool error',
    overLimit.isError && overLimit.text.startsWith('Daily limit reached'),
    overLimit.text,
  );

  const pro = await mcpClient(base, keys.pro);
  const added = await callJson(pro, 'mndex_watch_add', { kind: 'license_number', value: SMOKE_LICENSE });
  check('a Pro key adds a watch item', added.json?.added?.value === SMOKE_LICENSE, added.text);
  const before = await callJson(pro, 'mndex_alerts', {});
  check('alerts wait for a finished ingest tick', before.json?.as_of === null, before.text);

  const tick = await fetch(new URL(`/cdn-cgi/local/scheduled?time=${tickMs}&format=json`, base));
  const outcome = await tick.json().catch(() => null);
  check('one ingest tick runs', tick.ok && outcome?.outcome === 'ok', outcome ?? `status ${tick.status}`);

  const after = await callJson(pro, 'mndex_alerts', {});
  const changes = after.json?.alerts?.flatMap((item) => item.changes) ?? [];
  check(
    'the watch item alerts on its new permit',
    changes.some((change) => change.permit_number === SMOKE_PERMIT),
    after.text,
  );
  const status = await callJson(anonymous, 'mndex_status', {});
  const ran = status.json?.sources?.filter((source) => source.next_due_at !== NEVER_DUE) ?? null;
  check('the tick fetched no source', ran !== null && ran.length === 0, ran ?? status.text);
  await Promise.all([anonymous.close(), free.close(), pro.close()]);
}

async function main() {
  const now = new Date();
  const keys = { pro: `mndex_${randomBytes(32).toString('base64url')}`, free: `mndex_${randomBytes(32).toString('base64url')}` };
  const permitAt = isoSeconds(new Date(now.getTime() + HOUR_MS));
  const tickMs = now.getTime() + 2 * HOUR_MS;
  const persist = mkdtempSync(join(tmpdir(), 'mndex-smoke-'));
  const configPath = join(ROOT, '.wrangler/local-smoke.wrangler.json');
  mkdirSync(dirname(configPath), { recursive: true });
  writeFileSync(configPath, JSON.stringify(localConfig(), null, 2));
  const local = ['--local', '--persist-to', persist, '--config', configPath];
  let dev = null;
  try {
    wrangler(['d1', 'migrations', 'apply', 'DB', ...local]);
    const seedPath = join(persist, 'seed.sql');
    const sources = sourceIds(readFileSync(join(ROOT, 'src/tools/sources.ts'), 'utf8'));
    writeFileSync(seedPath, seedSql({ sources, proKey: keys.pro, freeKey: keys.free, now, permitAt }));
    wrangler(['d1', 'execute', 'DB', ...local, '--file', seedPath]);
    const port = await freePort();
    // Its own process group, so stopping it also stops the workerd process it starts.
    dev = spawn(
      'pnpm',
      ['exec', 'wrangler', 'dev', ...local, '--ip', '127.0.0.1', '--port', String(port), '--show-interactive-dev-session=false'],
      {
        cwd: ROOT,
        stdio: ['ignore', 'inherit', 'inherit'],
        env: smokeEnv(),
        detached: true,
      },
    );
    const base = `http://127.0.0.1:${port}/`;
    await waitUntilReady(base, dev);
    await runChecks(base, keys, tickMs);
    console.log('local smoke passed');
  } finally {
    if (dev?.pid !== undefined && dev.exitCode === null) process.kill(-dev.pid, 'SIGTERM');
    rmSync(persist, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(`local-smoke: ${error.message}`);
    process.exit(1);
  });
}
