import type { Env } from '../env.js';
import { formField, htmlPage } from '../pages/html.js';
import { BILLING_FORM, plansTable } from '../pages/public.js';
import { hashApiKey } from './keys.js';
import { stripePost } from './stripe.js';

// The free page carries the customer's upgrade token: never cache it or send its URL to other sites.
const PRIVATE = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };

interface KeyCustomer {
  id: number;
  plan: string;
  stripe_customer_id: string | null;
  upgrade_token: string | null;
}

const formPage = (status: number, notice = '') => htmlPage(status, 'Manage your plan', `${notice}${BILLING_FORM}`, PRIVATE);

function customerOfKey(db: D1Database, keyHash: string): Promise<KeyCustomer | null> {
  return db
    .prepare(
      `SELECT c.id, c.plan, c.stripe_customer_id, c.upgrade_token FROM api_keys k JOIN customers c ON c.id = k.customer_id
       WHERE k.key_hash = ? AND k.revoked_at IS NULL`,
    )
    .bind(keyHash)
    .first<KeyCustomer>();
}

function freePage(env: Env, customer: KeyCustomer): Response {
  if (customer.upgrade_token === null) throw new Error(`customer ${customer.id} has no upgrade token`);
  return htmlPage(
    200,
    'Upgrade your key',
    `<p>This key is on the Free plan. Subscribe here so the paid plan goes onto this key, and keep using it.</p>
${plansTable(env, customer.upgrade_token)}`,
    PRIVATE,
  );
}

async function portalRedirect(env: Env, customer: KeyCustomer, url: URL): Promise<Response> {
  if (customer.stripe_customer_id === null) throw new Error(`customer ${customer.id} is on ${customer.plan} with no Stripe customer`);
  const session = await stripePost<{ url: string }>(env, '/billing_portal/sessions', {
    customer: customer.stripe_customer_id,
    return_url: new URL('/', url).href,
  });
  return new Response(null, { status: 303, headers: { Location: session.url, ...PRIVATE } });
}

// A Free customer gets Subscribe links for their key; a paying one changes or cancels in the Stripe portal, since a
// second checkout would start a second subscription.
async function openBilling(request: Request, env: Env, url: URL): Promise<Response> {
  const key = (await formField(request, 'key'))?.trim() ?? '';
  if (key === '') return formPage(400, '<p>Paste your API key.</p>');
  const customer = await customerOfKey(env.DB, await hashApiKey(key));
  if (customer === null) return formPage(403, '<p>No active API key matches. Check the key and try again.</p>');
  return customer.plan === 'free' ? freePage(env, customer) : portalRedirect(env, customer, url);
}

export function handleBilling(request: Request, env: Env, url: URL): Promise<Response> | Response {
  if (request.method === 'GET' || request.method === 'HEAD') return formPage(200);
  if (request.method === 'POST') return openBilling(request, env, url);
  return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD, POST' } });
}
