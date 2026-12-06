import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = 'docs/endpoint-tracker.html';
const VERBS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'QUERY']);
const MANUAL_FIELDS = new Set(['ingest', 'tests', 'deployed', 'verifiedLive', 'note']);
const REGISTRY_DONE = new Set(['verified']);
const REGISTRY_HELD = new Set(['needs-human', 'skipped']);

const ticks = (cell) => [...cell.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
const bare = (url) => url.split('?')[0];

export function parseCatalog(text) {
  const rows = [];
  let source = '';
  for (const line of text.split('\n')) {
    if (line.startsWith('### ')) source = line.slice(4).trim();
    if (!line.startsWith('|') || source === '') continue;
    const [methods, paths, cls = '', evidence = '', tool = ''] = line
      .split('|')
      .slice(1)
      .map((cell) => cell.trim());
    const verbs = methods.split(',').map((verb) => verb.trim());
    if (!verbs.every((verb) => VERBS.has(verb))) continue;
    const tools = ticks(tool).filter((name) => name.startsWith('mndex_'));
    for (const method of verbs) {
      for (const url of ticks(paths).map(bare)) {
        rows.push({ key: `${method} ${url}`, method, url, source, cls: ticks(cls).join(', '), evidence, tools, toolNote: tool });
      }
    }
  }
  return rows;
}

export function parseRegistry(text) {
  const statuses = new Map();
  let id = null;
  for (const line of text.split('\n')) {
    const start = /^-\s+id:\s*(\S+)/.exec(line);
    if (start) id = start[1];
    const status = /^\s+status:\s*(\S+)/.exec(line);
    if (status && id !== null) statuses.set(id, status[1]);
  }
  return statuses;
}

export function parseRegisteredTools(text) {
  return new Set([...text.matchAll(/registerTool\(\s*'(mndex_[a-z0-9_]+)'/g)].map((match) => match[1]));
}

// Endpoints the capture tool saw for one source, keyed `${method} ${url}`; script finds have method UNKNOWN.
export function parseCaptures(json) {
  const seen = new Map();
  for (const endpoint of JSON.parse(json).endpoints) {
    seen.set(`${endpoint.method} ${endpoint.url}`, endpoint.foundIn.includes('network') ? 'network' : 'script');
  }
  return seen;
}

export function parseManual(json, knownKeys) {
  const manual = JSON.parse(json);
  for (const [key, entry] of Object.entries(manual)) {
    if (!knownKeys.has(key)) throw new Error(`endpoint-status.json: "${key}" is not a catalog row`);
    for (const field of Object.keys(entry)) {
      if (!MANUAL_FIELDS.has(field)) throw new Error(`endpoint-status.json: "${key}" has unknown field "${field}"`);
    }
  }
  return manual;
}

function capturedState(row, captures) {
  const seen = captures.get(row.source);
  if (seen === undefined) return undefined;
  return seen.get(row.key) ?? seen.get(`UNKNOWN ${row.url}`);
}

export function buildRows({ catalog, captures, samples, fixtures, sourceDocs, registry, schema, tools, manual }) {
  return catalog.map((row) => ({
    ...row,
    captured: capturedState(row, captures),
    sample: samples.has(row.source),
    fixture: fixtures.has(row.source),
    sourceDoc: sourceDocs.has(row.source),
    registryStatus: registry.get(row.source),
    schemaMapped: schema.includes(row.source),
    missingTools: row.tools.filter((tool) => !tools.has(tool)),
    own: manual[row.key] ?? {},
  }));
}

export const HEADERS = [
  'Endpoint',
  'Class',
  'Source',
  '1 Captured',
  '2 Sample',
  '3 Fixture',
  '4 Source doc',
  '5 Registry',
  '6 Schema',
  '7 Ingest',
  '8 Tool',
  '9 Tests',
  '10 Deployed',
  'Verified live',
  'Note',
];

const COPY_SCRIPT = `document.addEventListener("click",(event)=>{const button=event.target.closest("button.copy");if(!button)return;navigator.clipboard.writeText(button.dataset.copy).then(()=>{button.textContent="✓";setTimeout(()=>{button.textContent="⧉"},1000)},(error)=>{button.textContent="✗";button.title=String(error)})});`;

const escapeHtml = (text) => String(text).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);
const copyButton = (text) =>
  `<button class="copy" data-copy="${escapeHtml(text)}" title="Copy ${escapeHtml(text)}" aria-label="Copy">⧉</button>`;
const cell = (state, label, title = '') => ({ state, label, title });
const td = ({ state, label, title }, copy) =>
  `<td class="${state}" title="${escapeHtml(title)}">${escapeHtml(label)}${copyButton(copy)}</td>`;
const yes = (flag, label = 'yes') => (flag ? cell('ok', label) : cell('todo', '—'));
const filled = (value) => (value ? cell('ok', value === true ? 'yes' : value) : cell('todo', '—'));

function capturedCell(captured) {
  if (captured === 'network') return cell('ok', 'network');
  if (captured === 'script') return cell('warn', 'script only', 'found in page code, never seen on the network');
  return cell('todo', '—');
}

function registryCell(status) {
  if (status === undefined) return cell('todo', '—', 'no entry in sources/registry.yaml');
  if (REGISTRY_DONE.has(status)) return cell('ok', status);
  return cell(REGISTRY_HELD.has(status) ? 'warn' : 'todo', status);
}

function toolCell(row) {
  if (row.missingTools.length > 0)
    return cell('bad', 'missing', `named in the catalog but not registered anywhere in src/: ${row.missingTools.join(', ')}`);
  return row.tools.length > 0 ? cell('ok', row.tools.join(', ')) : cell('todo', '—', row.toolNote);
}

function rowHtml(row) {
  const cells = [
    cell('plain', row.cls),
    cell('plain', row.source),
    capturedCell(row.captured),
    yes(row.sample),
    yes(row.fixture),
    yes(row.sourceDoc),
    registryCell(row.registryStatus),
    yes(row.schemaMapped),
    filled(row.own.ingest),
    toolCell(row),
    filled(row.own.tests),
    filled(row.own.deployed),
    filled(row.own.verifiedLive),
    cell('plain', row.own.note ?? ''),
  ];
  return `<tr data-done="${row.own.verifiedLive ? '1' : '0'}">
<td class="key"><code>${escapeHtml(row.key)}</code>${copyButton(row.key)}</td>
${cells.map((content, index) => td(content, `${row.key} — ${HEADERS[index + 1]}`)).join('\n')}
</tr>`;
}

export function renderHtml(rows, generatedAt) {
  const sources = [...new Set(rows.map((row) => row.source))];
  const body = sources
    .map(
      (source) =>
        `<tr class="section"><th colspan="${HEADERS.length}">${escapeHtml(source)}</th></tr>${rows
          .filter((row) => row.source === source)
          .map(rowHtml)
          .join('')}`,
    )
    .join('');
  const done = rows.filter((row) => row.own.verifiedLive).length;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Endpoint Tracker</title>
<style>
:root{--bg:#fff;--fg:#1b1b1b;--muted:#666;--line:#ddd;--ok:#d9f2dd;--todo:#f3e3a6;--section:#f4f4f4;--bad:#f9d2d2;--warn:#fbefc7}
@media (prefers-color-scheme:dark){:root{--bg:#161616;--fg:#e8e8e8;--muted:#999;--line:#333;--ok:#1f4a28;--todo:#4f4520;--section:#222;--bad:#5a2020;--warn:#4f4316}}
body{background:var(--bg);color:var(--fg);font:13px/1.4 system-ui,sans-serif;margin:16px}
table{border-collapse:collapse;width:100%}th,td{border:1px solid var(--line);padding:3px 6px;text-align:left;vertical-align:top}
thead th{position:sticky;top:0;background:var(--bg)}tr.section th{background:var(--section);font-size:14px}
.ok{background:var(--ok)}.todo{background:var(--todo);color:var(--muted)}.bad{background:var(--bad)}.warn{background:var(--warn)}code{font-size:12px}
.copy{font-size:10px;line-height:1;margin-left:4px;padding:1px 3px;border:1px solid var(--line);border-radius:3px;background:transparent;color:var(--fg);opacity:.45;cursor:pointer}.copy:hover{opacity:1}
</style></head><body>
<h1>Endpoint Tracker</h1>
<p>Generated ${escapeHtml(generatedAt)} by <code>pnpm tracker</code> from <code>docs/endpoint-catalog.md</code>. Read-only: tick steps 7, 9, 10 and Verified live in <code>docs/endpoint-status.json</code>, then regenerate. ${done} of ${rows.length} rows verified live. Green is done, tan is not done yet, yellow is held or partial, red is a catalog error. ⧉ next to an endpoint copies it; ⧉ in a cell copies the endpoint and that column's header.</p>
<table><thead><tr>${HEADERS.map((header) => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead>
<tbody>${body}</tbody></table>
<script>${COPY_SCRIPT}</script>
</body></html>
`;
}

const readIfExists = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null);
const sourceText = (dir) =>
  readdirSync(dir, { recursive: true })
    .filter((name) => name.endsWith('.ts'))
    .map((name) => readFileSync(join(dir, name), 'utf8'))
    .join('\n');
const namesIn = (dir, keep) =>
  new Set(
    existsSync(dir)
      ? readdirSync(dir)
          .filter(keep)
          .map((name) => name.replace(/\.(json|md)$/, ''))
      : [],
  );

function readCaptures(root) {
  const dir = join(root, 'captures');
  const captures = new Map();
  for (const source of existsSync(dir) ? readdirSync(dir) : []) {
    const json = readIfExists(join(dir, source, 'endpoints.json'));
    if (json !== null) captures.set(source, parseCaptures(json));
  }
  return captures;
}

export function readRepo(root = ROOT) {
  const catalog = parseCatalog(readFileSync(join(root, 'docs/endpoint-catalog.md'), 'utf8'));
  const manualJson = readIfExists(join(root, 'docs/endpoint-status.json'));
  return {
    catalog,
    captures: readCaptures(root),
    samples: namesIn(join(root, 'samples'), (name) => readdirSync(join(root, 'samples', name)).length > 0),
    fixtures: namesIn(join(root, 'fixtures'), (name) => name.endsWith('.json')),
    sourceDocs: namesIn(join(root, 'docs/sources'), (name) => name.endsWith('.md')),
    registry: parseRegistry(readIfExists(join(root, 'sources/registry.yaml')) ?? ''),
    schema: readIfExists(join(root, 'docs/schema/normalized.md')) ?? '',
    tools: parseRegisteredTools(sourceText(join(root, 'src'))),
    manual: manualJson === null ? {} : parseManual(manualJson, new Set(catalog.map((row) => row.key))),
  };
}

if (import.meta.main) {
  try {
    writeFileSync(join(ROOT, OUT), renderHtml(buildRows(readRepo()), new Date().toISOString()));
    console.error(`tracker: wrote ${OUT}`);
  } catch (error) {
    console.error(`tracker: ${error.message}`);
    process.exit(1);
  }
}
