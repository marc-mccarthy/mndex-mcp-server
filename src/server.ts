import { type CallToolResult, McpServer } from '@modelcontextprotocol/server';
import type { Env } from './env.js';
import { newBids, newBidsInput } from './tools/new-bids.js';
import { SERVER_NAME, VERSION } from './version.js';

interface SourceStatus {
  source_id: string;
  last_success_at: string | null;
  next_due_at: string | null;
  last_error: string | null;
  rows_changed: number;
}

async function databaseStatus(db: D1Database): Promise<{ database: string; sources: SourceStatus[] }> {
  try {
    const { results } = await db
      .prepare('SELECT source_id, last_success_at, next_due_at, last_error, rows_changed FROM ingest_state ORDER BY source_id')
      .all<SourceStatus>();
    return { database: 'ok', sources: results };
  } catch (error) {
    return { database: `error: ${error instanceof Error ? error.message : String(error)}`, sources: [] };
  }
}

export async function statusResult(env: Env): Promise<CallToolResult> {
  const status = { server: SERVER_NAME, version: VERSION, ...(await databaseStatus(env.DB)) };
  return {
    content: [{ type: 'text', text: JSON.stringify(status) }],
    isError: status.database !== 'ok',
  };
}

export function createMndexServer(env: Env): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: VERSION });
  server.registerTool(
    'mndex_status',
    {
      title: 'MNdex status',
      description:
        'Reports the server version, whether the records database answers, and for each source when it last loaded, when it is next due and its last error.',
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () => statusResult(env),
  );
  server.registerTool(
    'mndex_new_bids',
    {
      title: 'New bids',
      description:
        'Bids, RFPs and other solicitations from Minnesota state, county and city sources that MNdex first saw since a date, newest first. Filter by agency, county, city, category, type or keyword. Each bid carries its source name, link and as-of date.',
      inputSchema: newBidsInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => newBids(env.DB, args),
  );
  return server;
}
