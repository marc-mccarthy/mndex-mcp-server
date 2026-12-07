import type { Env } from '../env.js';
import type { PlanId } from './plans.js';

const STRIPE_API = 'https://api.stripe.com/v1';
const STRIPE_TIMEOUT_MS = 10_000;
const SIGNATURE_TOLERANCE_SECONDS = 300;
// past_due keeps the plan while Stripe retries the payment; Stripe then cancels or marks it unpaid.
const PAID_STATUSES = new Set(['active', 'trialing', 'past_due']);
const PAID_PLANS: readonly string[] = ['pro', 'business'] satisfies PlanId[];

export interface CheckoutSession {
  id: string;
  status: string | null;
  client_reference_id: string | null;
  customer: string | null;
  subscription: string | null;
  customer_details: { email: string | null } | null;
}

export interface Subscription {
  id: string;
  customer: string;
  status: string;
  items: { data: { price: { lookup_key: string | null } }[] };
}

interface StripeEvent {
  type: string;
  data: { object: unknown };
}

export class StripeApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function hexBytes(hex: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from({ length: hex.length / 2 }, (_, index) => Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16));
}

export async function verifyStripeSignature(payload: string, header: string | null, secret: string, nowSeconds: number): Promise<boolean> {
  if (!secret) throw new Error('STRIPE_WEBHOOK_SECRET is not set');
  const parts = (header ?? '').split(',').map((part) => part.split('='));
  const timestamp = Number(parts.find(([name]) => name === 't')?.[1]);
  const signatures = parts.filter(([name, value]) => name === 'v1' && /^[0-9a-f]{64}$/.test(value ?? '')).map(([, value]) => value);
  if (!Number.isInteger(timestamp) || Math.abs(nowSeconds - timestamp) > SIGNATURE_TOLERANCE_SECONDS) return false;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const signed = encoder.encode(`${timestamp}.${payload}`);
  for (const signature of signatures) {
    if (await crypto.subtle.verify('HMAC', key, hexBytes(signature), signed)) return true;
  }
  return false;
}

export async function stripeGet<T>(env: Env, path: string): Promise<T> {
  if (!env.STRIPE_SECRET_KEY) throw new Error('STRIPE_SECRET_KEY is not set');
  const response = await fetch(`${STRIPE_API}${path}`, {
    headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` },
    signal: AbortSignal.timeout(STRIPE_TIMEOUT_MS),
  });
  if (response.ok) return (await response.json()) as T;
  const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
  throw new StripeApiError(response.status, `Stripe GET ${path} answered ${response.status}: ${body?.error?.message ?? 'no message'}`);
}

export const getSubscription = (env: Env, id: string) => stripeGet<Subscription>(env, `/subscriptions/${encodeURIComponent(id)}`);

export function planOfSubscription(subscription: Subscription): PlanId {
  if (!PAID_STATUSES.has(subscription.status)) return 'free';
  const lookupKey = subscription.items.data[0]?.price.lookup_key ?? null;
  if (lookupKey === null || !PAID_PLANS.includes(lookupKey)) {
    throw new Error(`subscription ${subscription.id} has price lookup key ${lookupKey}; expected pro or business`);
  }
  return lookupKey as PlanId;
}

function customerIdOf(reference: string): number {
  if (!/^\d+$/.test(reference)) throw new Error(`client_reference_id "${reference}" is not a customer id`);
  return Number(reference);
}

async function checkoutCustomer(db: D1Database, session: CheckoutSession, stripeCustomer: string, now: string): Promise<number> {
  if (session.client_reference_id !== null) return customerIdOf(session.client_reference_id);
  const email = session.customer_details?.email;
  if (!email) throw new Error(`checkout session ${session.id} has no customer email`);
  const id = await db
    .prepare(
      `INSERT INTO customers (email, plan, stripe_customer_id, created_at, updated_at) VALUES (?1, 'free', ?2, ?3, ?3)
       ON CONFLICT (stripe_customer_id) DO UPDATE SET stripe_customer_id = excluded.stripe_customer_id RETURNING id`,
    )
    .bind(email, stripeCustomer, now)
    .first<number>('id');
  if (id === null) throw new Error(`customer upsert for checkout session ${session.id} returned no id`);
  return id;
}

// Idempotent: the webhook and /welcome may both apply the same session, in either order, and replay it later.
export async function applyCheckoutSession(
  db: D1Database,
  session: CheckoutSession,
  subscription: Subscription,
  now: string,
): Promise<number> {
  if (session.customer === null) throw new Error(`checkout session ${session.id} has no Stripe customer`);
  const plan = planOfSubscription(subscription);
  const id = await checkoutCustomer(db, session, session.customer, now);
  // Only a Free customer or the same subscription changes: a stranger's checkout never relinks a paying account,
  // and an old session replayed never undoes a newer subscription.
  const updated = await db
    .prepare(
      `UPDATE customers SET plan = ?1, stripe_customer_id = ?2, stripe_subscription_id = ?3, updated_at = ?4
       WHERE id = ?5 AND (plan = 'free' OR ((stripe_customer_id IS NULL OR stripe_customer_id = ?2)
         AND (stripe_subscription_id IS NULL OR stripe_subscription_id = ?3))) RETURNING id`,
    )
    .bind(plan, session.customer, subscription.id, now, id)
    .first<number>('id');
  if (updated !== null || plan === 'free') return id;
  throw new Error(`customer ${id} does not exist or pays through another subscription`);
}

async function applySubscription(db: D1Database, subscription: Subscription, now: string): Promise<boolean> {
  const plan = planOfSubscription(subscription);
  // Only the customer's current subscription may change the plan; an old one ending must not undo a new one.
  const result = await db
    .prepare(
      `UPDATE customers SET plan = ?1, stripe_subscription_id = ?2, updated_at = ?3
       WHERE stripe_customer_id = ?4 AND (stripe_subscription_id IS NULL OR stripe_subscription_id = ?2)`,
    )
    .bind(plan, subscription.id, now, subscription.customer)
    .run();
  return result.meta.changes > 0;
}

const received = (ignored?: string) => Response.json(ignored === undefined ? { received: true } : { received: true, ignored });

async function handleEvent(event: StripeEvent, env: Env, now: string): Promise<Response> {
  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object as CheckoutSession;
      if (session.subscription === null) return received('not a subscription checkout');
      await applyCheckoutSession(env.DB, session, await getSubscription(env, session.subscription), now);
      return received();
    }
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted': {
      // Stripe may deliver events out of order, so act on the subscription as it is now, not as the event says.
      const subscription = await getSubscription(env, (event.data.object as Subscription).id);
      const changed = await applySubscription(env.DB, subscription, now);
      if (changed) return received();
      console.warn(`[mndex] stripe: no customer has subscription ${subscription.id} (Stripe customer ${subscription.customer})`);
      return received('no customer has this subscription');
    }
    default:
      return received(`event type ${event.type}`);
  }
}

export async function handleStripeWebhook(request: Request, env: Env, now: Date): Promise<Response> {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { Allow: 'POST' } });
  const payload = await request.text();
  const nowSeconds = Math.floor(now.getTime() / 1000);
  if (!(await verifyStripeSignature(payload, request.headers.get('Stripe-Signature'), env.STRIPE_WEBHOOK_SECRET, nowSeconds))) {
    return Response.json({ error: 'bad or expired Stripe-Signature' }, { status: 400 });
  }
  return handleEvent(JSON.parse(payload) as StripeEvent, env, now.toISOString());
}
