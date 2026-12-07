import type { Env } from '../env.js';
import { escapeHtml, htmlPage } from '../pages/html.js';
import { createFirstApiKey } from './keys.js';
import { KEY_PATH_PREFIX } from './metering.js';
import { planFor } from './plans.js';
import {
  applyCheckoutSession,
  BillingConflict,
  type CheckoutCustomer,
  type CheckoutSession,
  getSubscription,
  StripeApiError,
  stripeGet,
} from './stripe.js';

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

// A checkout for an account that already pays started a second subscription; MNdex never applies it.
function conflictPage(conflict: BillingConflict): Response {
  if (!conflict.hasPlan) {
    return page(
      404,
      'No account matches this checkout',
      '<p>The account this checkout was for does not exist, so no plan changed. Contact MNdex through the details on your Stripe receipt.</p>',
    );
  }
  return page(
    409,
    'Your account already has a plan',
    `<p>This checkout did not change your MNdex account: it already pays through another subscription. Change or
cancel your plan at <a href="/billing">/billing</a>. To get this payment back, contact MNdex through the details on
your Stripe receipt.</p>`,
  );
}

function revealPage(sessionId: string): Response {
  return page(
    200,
    'Payment received',
    `<p>Your API key is shown once, on the next page. Save it when it appears.</p>
<form method="post" action="/welcome?session_id=${escapeHtml(sessionId)}"><button type="submit">Show my API key</button></form>`,
  );
}

async function applyCheckout(env: Env, session: CheckoutSession, subscriptionId: string, now: Date): Promise<CheckoutCustomer | Response> {
  try {
    return await applyCheckoutSession(env.DB, session, await getSubscription(env, subscriptionId), now.toISOString());
  } catch (error) {
    if (!(error instanceof BillingConflict)) throw error;
    return conflictPage(error);
  }
}

async function finishCheckout(env: Env, session: CheckoutSession, subscriptionId: string, url: URL, now: Date): Promise<Response> {
  const customer = await applyCheckout(env, session, subscriptionId, now);
  if (customer instanceof Response) return customer;
  const plan = planFor(customer.plan);
  // A checkout that names an existing customer upgrades it; its keys are theirs, never shown to whoever paid.
  if (session.client_reference_id !== null) {
    return page(200, `You are on ${plan.name}`, '<p>Your plan is updated. Keep using your existing API key.</p>');
  }
  const created = await createFirstApiKey(env.DB, customer.id, now.toISOString());
  if (created === null) {
    return page(
      200,
      `You are on ${plan.name}`,
      '<p>Your API key was shown when this checkout first completed, and is never shown again.</p>',
    );
  }
  return keyPage(created.key, url);
}

export async function handleWelcome(request: Request, url: URL, env: Env, now: Date): Promise<Response> {
  if (!['GET', 'HEAD', 'POST'].includes(request.method)) {
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD, POST' } });
  }
  const sessionId = url.searchParams.get('session_id') ?? '';
  if (!/^cs_\w+$/.test(sessionId)) return page(400, 'No checkout found', '<p>This link has no valid checkout session.</p>');
  const session = await readSession(env, sessionId);
  if (session === null) return page(404, 'No checkout found', '<p>Stripe has no checkout session with this id.</p>');
  if (session.status !== 'complete' || session.subscription === null) {
    return page(409, 'Checkout not complete', '<p>This checkout has not completed. Finish paying, then reload this page.</p>');
  }
  // Only a POST creates a new account's key, so link previews and HEAD requests create nothing.
  if (session.client_reference_id === null && request.method !== 'POST') return revealPage(sessionId);
  return finishCheckout(env, session, session.subscription, url, now);
}
