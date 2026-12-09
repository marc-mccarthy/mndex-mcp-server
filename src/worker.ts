import { createMcpHandler } from '@modelcontextprotocol/server';
import { type Caller, KEY_PATH_PREFIX, MCP_PATH, meterCall, resolveCaller } from './billing/metering.js';
import { handleOAuth, isOAuthPath } from './billing/oauth.js';
import { handleBilling } from './billing/portal.js';
import { handleSignup } from './billing/signup.js';
import { handleStripeWebhook } from './billing/stripe.js';
import { handleWelcome } from './billing/welcome.js';
import type { Env } from './env.js';
import { homePage, privacyPage, termsPage } from './pages/public.js';
import { createMndexServer } from './server.js';

// Workerd treats every named export of the main module as an entrypoint, so this file exports only the handler and
// the Durable Object class the ingest runs in.
export { IngestRunner } from './ingest/runner.js';

const PAGES: Record<string, (url: URL, env: Env) => Response | Promise<Response>> = {
  '/': homePage,
  '/terms': termsPage,
  '/privacy': privacyPage,
};

function handleMcp(request: Request, env: Env, caller: Caller): Promise<Response> {
  const upgradeUrl = new URL('/', request.url).href;
  const access = { caller, upgradeUrl, meter: () => meterCall(env.DB, caller, new Date(), upgradeUrl) };
  const handler = createMcpHandler(() => createMndexServer(env, access), {
    onerror: (error) => console.error(`[mndex] mcp error: ${error.message}`),
  });
  return handler.fetch(request);
}

// workerd refuses jurisdictions, so only the local configs opt out; anything else keeps the ingest in the US.
function ingestRunners(env: Env) {
  return env.INGEST_JURISDICTION === 'none' ? env.INGEST_RUNNER : env.INGEST_RUNNER.jurisdiction('us');
}

async function handleMcpCaller(request: Request, env: Env, url: URL): Promise<Response> {
  const caller = await resolveCaller(env.DB, request, url);
  if (caller instanceof Response) return caller;
  return handleMcp(request, env, caller);
}

export default {
  fetch: (request, env, ctx) => {
    const url = new URL(request.url);
    if (isOAuthPath(url.pathname)) return handleOAuth(request, env, ctx, handleMcp);
    if (url.pathname === MCP_PATH || url.pathname.startsWith(KEY_PATH_PREFIX)) return handleMcpCaller(request, env, url);
    if (url.pathname === '/stripe/webhook') return handleStripeWebhook(request, env, new Date());
    if (url.pathname === '/welcome') return handleWelcome(request, url, env, new Date());
    if (url.pathname === '/billing') return handleBilling(request, env, url);
    if (url.pathname === '/signup') return handleSignup(request, env, url, new Date());
    const page = PAGES[url.pathname];
    if (page === undefined) return new Response('Not found', { status: 404 });
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    return page(url, env);
  },
  scheduled: (controller, env, ctx) => {
    if (env.MNDEX_INGEST === 'off') {
      console.error('[mndex] scheduled tick skipped: MNDEX_INGEST is off');
      return;
    }
    ctx.waitUntil(ingestRunners(env).getByName('ingest').run(controller.scheduledTime));
  },
} satisfies ExportedHandler<Env>;
