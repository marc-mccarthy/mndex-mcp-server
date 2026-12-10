import { readFileSync, writeFileSync } from 'node:fs';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

export const ANSWER_LIMIT = 20_000;
const LOOPBACK = new Set(['127.0.0.1', 'localhost']);

export function evalUrl(mcpUrl) {
  const value = mcpUrl?.trim() ?? '';
  if (!value) throw new Error('MCP_URL is empty; set it to an MNdex /mcp URL');
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`MCP_URL is not a URL: "${value}"`);
  }
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname));
  if (!secure || url.pathname !== '/mcp' || url.search || url.hash || url.username || url.password) {
    throw new Error(`MCP_URL must be an https:// URL ending in /mcp (http only on 127.0.0.1 or localhost), got "${value}"`);
  }
  return url;
}

function valueAt(body, path) {
  let value = body;
  for (const part of path.split('.')) {
    if (value === null || typeof value !== 'object' || !(part in value)) return undefined;
    value = value[part];
  }
  return value;
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const isReference = (value) =>
  value !== null && typeof value === 'object' && typeof value.$from === 'string' && typeof value.path === 'string';

// A {"$from": "<case id>", "path": "<dot path>"} arg takes that value from an earlier case's JSON answer.
export function resolveArgs(args, answers) {
  const resolved = {};
  for (const [name, value] of Object.entries(args ?? {})) {
    if (!isReference(value)) {
      resolved[name] = value;
      continue;
    }
    if (!answers.has(value.$from)) throw new Error(`${name}: case ${value.$from} has not run before this one`);
    const found = valueAt(parseJson(answers.get(value.$from)), value.path);
    if (found === undefined || found === null) throw new Error(`${name}: ${value.$from}'s answer has no ${value.path}`);
    resolved[name] = found;
  }
  return resolved;
}

const isSection = (value) => value !== null && typeof value === 'object' && Array.isArray(value.items);

// Lists count their entries, profile sections ({items, more}) their items, and any other JSON object is one record.
export function countRecords(text, isError) {
  if (isError) return null;
  const body = parseJson(text);
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return Array.isArray(body) ? body.length : null;
  let count = 0;
  let lists = 0;
  for (const value of Object.values(body)) {
    if (Array.isArray(value)) {
      count += value.length;
      lists += 1;
    } else if (isSection(value)) {
      count += value.items.length;
      lists += 1;
    }
  }
  return lists === 0 ? 1 : count;
}

export function runChecks(expect, { isError, count, text }) {
  const lower = text.toLowerCase();
  const missing = (expect.contains ?? []).filter((word) => !lower.includes(word.toLowerCase()));
  const checks = {
    error: isError === (expect.error === true),
    min_results: (count ?? 0) >= (expect.min_results ?? 0),
    contains: missing.length === 0,
  };
  return { checks, missing, pass: Object.values(checks).every(Boolean) };
}

export function answerText(result) {
  return (result.content ?? []).map((part) => (part.type === 'text' ? part.text : `[${part.type}]`)).join('\n');
}

export function caseRecord(question, { args, isError, text, durationMs }) {
  const count = countRecords(text, isError);
  const { checks, missing, pass } = runChecks(question.expect ?? {}, { isError, count, text });
  return {
    id: question.id,
    tool: question.tool,
    kind: question.kind,
    question: question.question,
    args,
    pass,
    checks,
    ...(missing.length > 0 ? { missing } : {}),
    isError,
    count,
    duration_ms: durationMs,
    answer: text.slice(0, ANSWER_LIMIT),
    ...(text.length > ANSWER_LIMIT ? { truncated: true, answer_length: text.length } : {}),
  };
}

function tally(records, field) {
  const groups = {};
  for (const record of records) {
    groups[record[field]] ??= { total: 0, passed: 0, failed: 0 };
    const group = groups[record[field]];
    group.total += 1;
    group[record.pass ? 'passed' : 'failed'] += 1;
  }
  return groups;
}

export function summarize(records, target, date) {
  const passed = records.filter((record) => record.pass).length;
  return {
    target,
    date,
    total: records.length,
    passed,
    failed: records.length - passed,
    by_tool: tally(records, 'tool'),
    by_kind: tally(records, 'kind'),
  };
}

// Results files are committed: hide the API key and any webhook signing secret an answer shows (mndex_alert_webhook).
export function scrub(text, key) {
  const withoutKey = key ? text.split(key).join('[api key]') : text;
  return withoutKey.replace(/whsec_[0-9a-f]+/g, '[signing secret]');
}

async function connect(url, key) {
  const client = new Client({ name: 'mndex-eval', version: '0.0.0' });
  const requestInit = key ? { headers: { Authorization: `Bearer ${key}` } } : undefined;
  await client.connect(new StreamableHTTPClientTransport(url, { requestInit }));
  return client;
}

async function runCase(question, clients, answers, key) {
  const started = performance.now();
  let args = question.args ?? {};
  let isError;
  let text;
  try {
    args = resolveArgs(question.args, answers);
    const result = await (await clients(question.key !== false)).callTool({ name: question.tool, arguments: args });
    isError = result.isError === true;
    text = answerText(result);
  } catch (error) {
    isError = true;
    text = `eval: the call threw: ${error.message}`;
  }
  text = scrub(text, key);
  answers.set(question.id, text);
  return caseRecord(question, { args, isError, text, durationMs: Math.round(performance.now() - started) });
}

async function main() {
  const [questionsPath, resultsPath] = process.argv.slice(2);
  if (!questionsPath || !resultsPath) throw new Error('usage: node scripts/eval.mjs <questions.json> <results.json>');
  const url = evalUrl(process.env.MCP_URL);
  const key = process.env.EVAL_API_KEY?.trim() || undefined;
  const questions = JSON.parse(readFileSync(questionsPath, 'utf8'));
  const open = new Map();
  const clients = async (keyed) => {
    const name = keyed && key ? 'key' : 'anonymous';
    if (!open.has(name)) open.set(name, await connect(url, name === 'key' ? key : undefined));
    return open.get(name);
  };
  const date = new Date().toISOString();
  const answers = new Map();
  const records = [];
  try {
    for (const question of questions) {
      const record = await runCase(question, clients, answers, key);
      records.push(record);
      console.log(`${record.pass ? 'pass' : 'FAIL'} ${record.id} ${record.tool} ${record.duration_ms}ms`);
      writeFileSync(resultsPath, `${JSON.stringify({ summary: summarize(records, url.href, date), results: records }, null, 2)}\n`);
    }
  } finally {
    for (const client of open.values()) await client.close();
  }
  const summary = summarize(records, url.href, date);
  console.log(`${summary.passed} of ${summary.total} passed, ${summary.failed} failed; results in ${resultsPath}`);
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(`eval: ${error.message}`);
    process.exit(1);
  });
}
