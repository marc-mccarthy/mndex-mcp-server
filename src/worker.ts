import { createMcpHandler } from '@modelcontextprotocol/server';
import { type Access, KEY_PATH_PREFIX, meterCall, resolveCaller } from './billing/metering.js';
import { handleStripeWebhook } from './billing/stripe.js';
import { handleWelcome } from './billing/welcome.js';
import type { Env } from './env.js';
import { runIngest } from './ingest/scheduler.js';
import { createMndexServer } from './server.js';

export const MCP_PATH = '/mcp';

function handleMcp(request: Request, env: Env, access: Access): Promise<Response> {
  const handler = createMcpHandler(() => createMndexServer(env, access), {
    onerror: (error) => console.error(`[mndex] mcp error: ${error.message}`),
  });
  return handler.fetch(request);
}

async function handleMcpCaller(request: Request, env: Env, url: URL): Promise<Response> {
  const caller = await resolveCaller(env.DB, request, url);
  if (caller instanceof Response) return caller;
  const upgradeUrl = new URL('/', url).href;
  return handleMcp(request, env, { caller, upgradeUrl, meter: () => meterCall(env.DB, caller, new Date(), upgradeUrl) });
}

export default {
  fetch: (request, env) => {
    const url = new URL(request.url);
    if (url.pathname === MCP_PATH || url.pathname.startsWith(KEY_PATH_PREFIX)) return handleMcpCaller(request, env, url);
    if (url.pathname === '/stripe/webhook') return handleStripeWebhook(request, env, new Date());
    if (url.pathname === '/welcome') return handleWelcome(url, env, new Date());
    return new Response('Not found', { status: 404 });
  },
  scheduled: (controller, env, ctx) => {
    ctx.waitUntil(runIngest(env, new Date(controller.scheduledTime)));
  },
} satisfies ExportedHandler<Env>;
