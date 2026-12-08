import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, isRecorded, mergeEndpoints, mineScript, parsePlaywrightRequests, toHar } from './endpoints.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SOURCE_ID = /^[a-z0-9][a-z0-9_-]*$/;
const START_TIMEOUT_MS = 15_000;
const LOAD_TIMEOUT_MS = 60_000;
const DEFAULT_SETTLE_MS = 5_000;
const TEXT_TYPE = /json|xml|csv|text|javascript|html/i;

const USAGE = 'usage: pnpm capture <source_id> <url> [--settle <ms>] | pnpm capture <source_id> --playwright <session>';

export function parseArgs(args) {
  const [source, url, ...rest] = args;
  if (!source || !SOURCE_ID.test(source)) return { error: `${USAGE}; source_id is lowercase letters, digits, - or _` };
  if (url === '--playwright') {
    return rest.length === 1 && rest[0] !== '' ? { source, session: rest[0] } : { error: `--playwright takes one session name; ${USAGE}` };
  }
  if (!url || !/^https?:\/\//.test(url)) return { error: `not an http(s) URL: ${url ?? '(missing)'}` };
  if (rest.length === 0) return { source, url, settleMs: DEFAULT_SETTLE_MS };
  const settleMs = Number(rest[1]);
  if (rest[0] !== '--settle' || rest.length !== 2 || !Number.isInteger(settleMs) || settleMs < 0) {
    return { error: '--settle takes one whole number of milliseconds' };
  }
  return { source, url, settleMs };
}

export function harName(url, at) {
  const { hostname, pathname } = new URL(url);
  const slug = `${hostname}${pathname}`
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `${slug}-${at.toISOString().replace(/[:.]/g, '-')}.har`;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function withTimeout(promise, ms, what) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} took longer than ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function launchChrome(chromePath, profileDir) {
  const chrome = spawn(
    chromePath,
    ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profileDir}`, '--no-first-run', 'about:blank'],
    {
      stdio: ['ignore', 'ignore', 'pipe'],
    },
  );
  const endpoint = new Promise((resolve, reject) => {
    let seen = '';
    chrome.stderr.on('data', (chunk) => {
      seen += chunk;
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(seen);
      if (match) resolve(match[1]);
    });
    chrome.on('error', (error) => reject(new Error(`could not start Chrome at ${chromePath}: ${error.message}`)));
    chrome.on('exit', (code) => reject(new Error(`Chrome exited (${code}) before it opened its debugging port`)));
  });
  return { chrome, endpoint: withTimeout(endpoint, START_TIMEOUT_MS, 'starting Chrome') };
}

function connect(wsUrl) {
  const socket = new WebSocket(wsUrl);
  const pending = new Map();
  const listeners = [];
  let nextId = 1;
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data));
    if (message.id === undefined) {
      for (const listener of listeners) listener(message);
      return;
    }
    const waiting = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) waiting.reject(new Error(`${waiting.method}: ${message.error.message}`));
    else waiting.resolve(message.result ?? {});
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { method, resolve, reject });
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  const open = new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', () => reject(new Error(`could not connect to ${wsUrl}`)), { once: true });
  });
  return { open, send, on: (listener) => listeners.push(listener), close: () => socket.close() };
}

function recordTraffic(cdp, sessionId) {
  const requests = new Map();
  const finished = [];
  let loaded;
  const loadFired = new Promise((resolve) => {
    loaded = resolve;
  });
  cdp.on(({ method, params, sessionId: from }) => {
    if (from !== sessionId) return;
    if (method === 'Page.loadEventFired') loaded();
    if (method === 'Network.requestWillBeSent') {
      requests.set(params.requestId, {
        method: params.request.method,
        url: params.request.url,
        type: params.type ?? 'Other',
        startedDateTime: new Date(params.wallTime * 1000).toISOString(),
        requestHeaders: params.request.headers,
        postData: params.request.postData,
      });
    }
    const request = requests.get(params?.requestId);
    if (request === undefined) return;
    if (method === 'Network.responseReceived') {
      request.status = params.response.status;
      request.contentType = params.response.mimeType;
      request.responseHeaders = params.response.headers;
      request.type = params.type ?? request.type;
    }
    if (method === 'Network.loadingFinished') finished.push(params.requestId);
  });
  return { requests, finished, loadFired };
}

async function bodyOf(cdp, sessionId, requestId) {
  try {
    const { body, base64Encoded } = await cdp.send('Network.getResponseBody', { requestId }, sessionId);
    return base64Encoded ? undefined : body;
  } catch {
    // Chrome drops bodies it no longer holds (redirects, evicted cache); the request is still recorded.
    return undefined;
  }
}

async function collect(cdp, sessionId, traffic, pageUrl) {
  const exchanges = [];
  const sightings = [];
  for (const requestId of traffic.finished) {
    const request = traffic.requests.get(requestId);
    if (!/^https?:/.test(request.url)) continue;
    const recorded = isRecorded(request.type, request.url);
    const wantsBody = request.type === 'Script' || (recorded && TEXT_TYPE.test(request.contentType ?? ''));
    const body = wantsBody ? await bodyOf(cdp, sessionId, requestId) : undefined;
    if (request.type === 'Script') {
      if (body !== undefined)
        sightings.push(...mineScript(body, pageUrl).map((found) => ({ ...found, foundIn: ['script'], pages: [pageUrl] })));
      continue;
    }
    if (!recorded) continue;
    exchanges.push({ ...request, body });
    sightings.push({
      ...describe(request.method, request.url),
      foundIn: ['network'],
      pages: [pageUrl],
      status: request.status,
      contentType: request.contentType,
    });
  }
  return { exchanges, sightings };
}

async function capturePage(chromePath, { url, settleMs }) {
  const profileDir = mkdtempSync(join(tmpdir(), 'mndex-capture-'));
  const { chrome, endpoint } = launchChrome(chromePath, profileDir);
  try {
    const cdp = connect(await endpoint);
    await cdp.open;
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const traffic = recordTraffic(cdp, sessionId);
    await cdp.send('Network.enable', {}, sessionId);
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Page.navigate', { url }, sessionId);
    await withTimeout(traffic.loadFired, LOAD_TIMEOUT_MS, `loading ${url}`);
    await sleep(settleMs);
    const result = await collect(cdp, sessionId, traffic, url);
    cdp.close();
    return result;
  } finally {
    await stopChrome(chrome);
    rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

// Chrome keeps writing its profile until it exits, so the profile is removed only after the exit event.
function stopChrome(chrome) {
  if (chrome.exitCode !== null || chrome.signalCode !== null) return Promise.resolve();
  const exited = new Promise((resolve) => chrome.once('exit', resolve));
  chrome.kill();
  return withTimeout(exited, START_TIMEOUT_MS, 'stopping Chrome');
}

function playwright(session, args) {
  const result = spawnSync('playwright-cli', [`-s=${session}`, '--raw', ...args], { encoding: 'utf8' });
  if (result.error) throw new Error(`could not run playwright-cli: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`playwright-cli ${args.join(' ')} failed: ${result.stderr || result.stdout}`);
  return result.stdout;
}

// The requests a Playwright CLI session has made so far, including those its clicks and searches triggered.
function importPlaywright(session) {
  const pageUrl = JSON.parse(playwright(session, ['eval', 'location.href']).trim());
  return { url: pageUrl, sightings: parsePlaywrightRequests(playwright(session, ['requests']), pageUrl) };
}

function saveEndpoints(root, source, sightings, at) {
  const dir = join(root, 'captures', source);
  mkdirSync(dir, { recursive: true });
  const endpointsPath = join(dir, 'endpoints.json');
  const existing = existsSync(endpointsPath) ? JSON.parse(readFileSync(endpointsPath, 'utf8')).endpoints : [];
  const endpoints = mergeEndpoints(existing, sightings);
  writeFileSync(endpointsPath, `${JSON.stringify({ source, updatedAt: at.toISOString(), endpoints }, null, 2)}\n`);
  return { endpointsPath, total: endpoints.length };
}

function saveHar(root, source, url, exchanges, at) {
  const harPath = join(root, 'captures', source, harName(url, at));
  writeFileSync(harPath, JSON.stringify(toHar(exchanges, url)));
  return harPath;
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if ('error' in parsed) throw new Error(parsed.error);
  const at = new Date();
  if ('session' in parsed) {
    const { url, sightings } = importPlaywright(parsed.session);
    const saved = saveEndpoints(ROOT, parsed.source, sightings, at);
    console.error(`capture: ${sightings.length} requests from Playwright session ${parsed.session} (${url})`);
    console.error(`capture: ${saved.total} endpoints for ${parsed.source} in ${saved.endpointsPath}`);
    return;
  }
  const chromePath = process.env.CHROME_PATH || DEFAULT_CHROME;
  if (!existsSync(chromePath)) throw new Error(`no Chrome at ${chromePath}; set CHROME_PATH`);
  const result = await capturePage(chromePath, parsed);
  const saved = saveEndpoints(ROOT, parsed.source, result.sightings, at);
  const harPath = saveHar(ROOT, parsed.source, parsed.url, result.exchanges, at);
  const network = result.sightings.filter((s) => s.foundIn.includes('network')).length;
  console.error(`capture: ${network} network requests and ${result.sightings.length - network} script finds on ${parsed.url}`);
  console.error(`capture: ${saved.total} endpoints for ${parsed.source} in ${saved.endpointsPath}; HAR at ${harPath}`);
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(`capture: ${error.message}`);
    process.exit(1);
  });
}
