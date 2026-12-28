import { writeFileSync } from 'node:fs';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { runChecks, smokeUrls } from './prod-smoke.mjs';

// The Cron Trigger loads once a week (CRON_SCHEDULE), so eight days without a load means it stopped.
export const STALE_LOAD_HOURS = 8 * 24;
const HOUR_MS = 3_600_000;

// One line per problem, worded the same while the problem lasts, so an unchanged list reads as "nothing new".
export function healthProblems({ smokeError, status, statusError }, now) {
  const problems = [];
  if (smokeError) problems.push(`The production smoke test failed: ${smokeError}`);
  if (statusError) problems.push(`mndex_status could not be read: ${statusError}`);
  if (!status) return problems;
  if (status.database !== 'ok') problems.push('mndex_status reports that the database does not answer.');
  const lastLoad = status.last_load_at ? Date.parse(status.last_load_at) : Number.NaN;
  if (!(now - lastLoad <= STALE_LOAD_HOURS * HOUR_MS)) {
    problems.push(`The scheduled load has not finished since ${status.last_load_at ?? 'the database was created'}.`);
  }
  for (const source of status.sources ?? []) {
    if (source.last_error) problems.push(`\`${source.source_id}\` failed its last load: ${source.last_error}`);
  }
  return problems;
}

export function healthReport(problems) {
  if (problems.length === 0) return 'All production checks pass.\n';
  return [
    'The daily production check found these problems. This issue is updated when the list changes and closed when',
    'every check passes again. `docs/sources/<source id>.md` explains each source.',
    '',
    ...problems.map((problem) => `- ${problem}`),
    '',
  ].join('\n');
}

async function readStatus(mcp) {
  const client = new Client({ name: 'mndex-prod-health', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(mcp));
  try {
    const result = await client.callTool({ name: 'mndex_status', arguments: {} });
    return JSON.parse(result.content?.[0]?.text ?? 'null');
  } finally {
    await client.close();
  }
}

async function main(reportPath) {
  if (!reportPath) throw new Error('usage: node scripts/prod-health.mjs <report file>');
  const urls = smokeUrls(process.env.MCP_URL);
  const checks = {};
  await runChecks(urls).catch((error) => {
    checks.smokeError = error.message;
  });
  checks.status = await readStatus(urls.mcp).catch((error) => {
    checks.statusError = error.message;
    return null;
  });
  const problems = healthProblems(checks, Date.now());
  writeFileSync(reportPath, healthReport(problems));
  console.log(problems.length === 0 ? 'prod health: all checks pass' : `prod health: ${problems.length} problem(s)`);
  process.exitCode = problems.length === 0 ? 0 : 1;
}

if (import.meta.main) {
  main(process.argv[2]).catch((error) => {
    console.error(`prod-health: ${error.message}`);
    process.exit(2);
  });
}
