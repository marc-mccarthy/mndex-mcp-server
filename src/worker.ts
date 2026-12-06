import { createMcpHandler } from '@modelcontextprotocol/server';
import type { Env } from './env.js';
import { createMndexServer } from './server.js';

export const MCP_PATH = '/mcp';

function handleMcp(request: Request, env: Env): Promise<Response> {
  const handler = createMcpHandler(() => createMndexServer(env), {
    onerror: (error) => console.error(`[mndex] mcp error: ${error.message}`),
  });
  return handler.fetch(request);
}

export default {
  fetch: (request, env) => {
    if (new URL(request.url).pathname === MCP_PATH) return handleMcp(request, env);
    return new Response('Not found', { status: 404 });
  },
} satisfies ExportedHandler<Env>;
