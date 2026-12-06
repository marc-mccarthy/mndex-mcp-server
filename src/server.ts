import { type CallToolResult, McpServer } from '@modelcontextprotocol/server';
import type { Env } from './env.js';
import { SERVER_NAME, VERSION } from './version.js';

async function databaseStatus(db: D1Database): Promise<string> {
  try {
    await db.prepare('SELECT 1').first();
    return 'ok';
  } catch (error) {
    return `error: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export async function statusResult(env: Env): Promise<CallToolResult> {
  const status = { server: SERVER_NAME, version: VERSION, database: await databaseStatus(env.DB) };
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
      description: 'Reports the server version and whether the records database answers.',
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () => statusResult(env),
  );
  return server;
}
