import type { Env } from '../env.js';
import { escapeHtml, htmlPage } from '../pages/html.js';
import { createFirstApiKey } from './keys.js';
import { KEY_PATH_PREFIX } from './metering.js';
import { planFor } from './plans.js';
import { applyCheckoutSession, type CheckoutSession, getSubscription, StripeApiError, stripeGet } from './stripe.js';

// The page may show a key: never cache it or leak its URL (which holds the session id) to other sites.
const PRIVATE = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };

const page = (status: number, title: string, body: string) => htmlPage(status, title, body, PRIVATE);

async function readSession(env: Env, id: string): Promise<CheckoutSession | null> {
  try {
    return await stripeGet<CheckoutSession>(env, `/checkout/sessions/${encodeURIComponent(id)}`);
  } catch (error) {
    if (error instanceof StripeApiError && error.status === 404) return null;
    throw error;
  }
}

// extra is trusted HTML added below the key.
export function keyPage(key: string, url: URL, extra = ''): Response {
  const connector = new URL(`${KEY_PATH_PREFIX}${key}`, url).href;
  return page(
    200,
    'Welcome to MNdex',
    `<p>Your API key is shown only once. Save it now:</p>
<pre>${escapeHtml(key)}</pre>
<p>Connector URL for claude.ai (Settings → Connectors):</p>
<pre>${escapeHtml(connector)}</pre>
<p>Other MCP clients can call <code>${escapeHtml(new URL('/mcp', url).href)}</code> with the header
<code>Authorization: Bearer &lt;key&gt;</code>.</p>${extra}`,
  );
}

export async function handleWelcome(url: URL, env: Env, now: Date): Promise<Response> {
  const sessionId = url.searchParams.get('session_id') ?? '';
  if (!/^cs_\w+$/.test(sessionId)) return page(400, 'No checkout found', '<p>This link has no valid checkout session.</p>');
  const session = await readSession(env, sessionId);
  if (session === null) return page(404, 'No checkout found', '<p>Stripe has no checkout session with this id.</p>');
  if (session.status !== 'complete' || session.subscription === null) {
    return page(409, 'Checkout not complete', '<p>This checkout has not completed. Finish paying, then reload this page.</p>');
  }
  const customerId = await applyCheckoutSession(env.DB, session, await getSubscription(env, session.subscription), now.toISOString());
  const planId = await env.DB.prepare('SELECT plan FROM customers WHERE id = ?').bind(customerId).first<string>('plan');
  if (planId === null) throw new Error(`checkout session ${session.id} names customer ${customerId}, who does not exist`);
  const plan = planFor(planId);
  // A checkout that names an existing customer upgrades it; its keys are theirs, never shown to whoever paid.
  if (session.client_reference_id !== null) {
    return page(200, `You are on ${plan.name}`, '<p>Your plan is updated. Keep using your existing API key.</p>');
  }
  const created = await createFirstApiKey(env.DB, customerId, now.toISOString());
  if (created === null) {
    return page(
      200,
      `You are on ${plan.name}`,
      '<p>Your API key was shown when this checkout first completed, and is never shown again.</p>',
    );
  }
  return keyPage(created.key, url);
}
