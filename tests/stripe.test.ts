import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiKey, createCustomer, hashApiKey } from '../src/billing/keys.js';
import {
  applyCheckoutSession,
  type CheckoutSession,
  handleStripeWebhook,
  planOfSubscription,
  type Subscription,
  stripeGet,
  stripePost,
  verifyStripeSignature,
} from '../src/billing/stripe.js';
import { handleWelcome } from '../src/billing/welcome.js';
import type { Env } from '../src/env.js';
import { createTestDb } from './d1.js';

const SECRET = 'whsec_test_secret';
const TOKEN = 'upgrade-token-a';
const NOW = new Date('2026-12-07T12:00:00Z');
const NOW_SECONDS = NOW.getTime() / 1000;

let env: Env;
let stripeObjects: Record<string, { status: number; body: unknown }>;
const fetchMock = vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
  const path = new URL(String(input)).pathname;
  const answer = stripeObjects[path] ?? { status: 404, body: { error: { message: `No such object: ${path}` } } };
  return Response.json(answer.body, { status: answer.status });
});

beforeEach(() => {
  env = { DB: createTestDb(), STRIPE_SECRET_KEY: 'sk_test_123', STRIPE_WEBHOOK_SECRET: SECRET } as Env;
  stripeObjects = {};
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function subscription(overrides: Partial<Subscription> = {}, lookupKey: string | null = 'pro'): Subscription {
  return { id: 'sub_1', customer: 'cus_1', status: 'active', items: { data: [{ price: { lookup_key: lookupKey } }] }, ...overrides };
}

function session(overrides: Partial<CheckoutSession> = {}): CheckoutSession {
  return {
    id: 'cs_test_1',
    status: 'complete',
    client_reference_id: null,
    customer: 'cus_1',
    subscription: 'sub_1',
    customer_details: { email: 'buyer@example.com' },
    ...overrides,
  };
}

function stripeHas(sub: Subscription, checkout?: CheckoutSession) {
  stripeObjects[`/v1/subscriptions/${sub.id}`] = { status: 200, body: { object: 'subscription', ...sub } };
  if (checkout) stripeObjects[`/v1/checkout/sessions/${checkout.id}`] = { status: 200, body: { object: 'checkout.session', ...checkout } };
}

function sign(payload: string, timestamp = NOW_SECONDS, secret = SECRET) {
  return `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex')}`;
}

function event(type: string, object: unknown) {
  return JSON.stringify({
    id: 'evt_1',
    object: 'event',
    api_version: '2026-11-17',
    created: NOW_SECONDS,
    livemode: false,
    type,
    data: { object },
  });
}

async function deliver(payload: string, signature: string | null = sign(payload)) {
  const headers: Record<string, string> = signature === null ? {} : { 'Stripe-Signature': signature };
  return handleStripeWebhook(new Request('https://mndex.example/stripe/webhook', { method: 'POST', body: payload, headers }), env, NOW);
}

const customerRow = (id: number) =>
  env.DB.prepare('SELECT plan, stripe_customer_id, stripe_subscription_id FROM customers WHERE id = ?').bind(id).first();

describe('verifyStripeSignature', () => {
  const payload = '{"id":"evt_1"}';

  it('accepts a fresh signature from any v1 entry', async () => {
    expect(await verifyStripeSignature(payload, sign(payload), SECRET, NOW_SECONDS)).toBe(true);
    const rolled = `t=${NOW_SECONDS},v1=${'0'.repeat(64)},${sign(payload).split(',')[1]},v0=abc`;
    expect(await verifyStripeSignature(payload, rolled, SECRET, NOW_SECONDS + 300)).toBe(true);
  });

  it('rejects a missing, malformed, stale, tampered or wrongly keyed signature', async () => {
    expect(await verifyStripeSignature(payload, null, SECRET, NOW_SECONDS)).toBe(false);
    expect(await verifyStripeSignature(payload, 'v1,t', SECRET, NOW_SECONDS)).toBe(false);
    expect(await verifyStripeSignature(payload, `t=${NOW_SECONDS}`, SECRET, NOW_SECONDS)).toBe(false);
    expect(await verifyStripeSignature(payload, sign(payload, NOW_SECONDS - 301), SECRET, NOW_SECONDS)).toBe(false);
    expect(await verifyStripeSignature(`${payload} `, sign(payload), SECRET, NOW_SECONDS)).toBe(false);
    expect(await verifyStripeSignature(payload, sign(payload, NOW_SECONDS, 'whsec_other'), SECRET, NOW_SECONDS)).toBe(false);
  });

  it('refuses to run without a webhook secret', async () => {
    await expect(verifyStripeSignature(payload, sign(payload), '', NOW_SECONDS)).rejects.toThrow('STRIPE_WEBHOOK_SECRET is not set');
  });
});

describe('stripeGet', () => {
  it('sends the secret key and returns the object', async () => {
    stripeHas(subscription());
    expect(await stripeGet(env, '/subscriptions/sub_1')).toMatchObject({ id: 'sub_1' });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://api.stripe.com/v1/subscriptions/sub_1');
    expect(init.headers).toEqual({ Authorization: 'Bearer sk_test_123' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("throws Stripe's error message and status", async () => {
    await expect(stripeGet(env, '/subscriptions/sub_x')).rejects.toMatchObject({
      status: 404,
      message: 'Stripe GET /subscriptions/sub_x answered 404: No such object: /v1/subscriptions/sub_x',
    });
    fetchMock.mockResolvedValueOnce(new Response('upstream down', { status: 502 }));
    await expect(stripeGet(env, '/subscriptions/sub_1')).rejects.toThrow('answered 502: no message');
  });

  it('refuses to run without a secret key', async () => {
    env.STRIPE_SECRET_KEY = '';
    await expect(stripeGet(env, '/subscriptions/sub_1')).rejects.toThrow('STRIPE_SECRET_KEY is not set');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('stripePost', () => {
  it('sends a form-encoded body with the secret key and returns the object', async () => {
    stripeObjects['/v1/billing_portal/sessions'] = { status: 200, body: { url: 'https://billing.stripe.com/p/session/x' } };
    const session = await stripePost(env, '/billing_portal/sessions', { customer: 'cus_1', return_url: 'https://mndex.example/' });
    expect(session).toEqual({ url: 'https://billing.stripe.com/p/session/x' });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ Authorization: 'Bearer sk_test_123', 'Content-Type': 'application/x-www-form-urlencoded' });
    expect(String(init.body)).toBe('customer=cus_1&return_url=https%3A%2F%2Fmndex.example%2F');
  });

  it("throws Stripe's error message and status", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: { message: 'No configuration provided' } }, { status: 400 }));
    await expect(stripePost(env, '/billing_portal/sessions', { customer: 'cus_1' })).rejects.toMatchObject({
      status: 400,
      message: 'Stripe POST /billing_portal/sessions answered 400: No configuration provided',
    });
  });
});

describe('planOfSubscription', () => {
  it("reads the plan from the price's lookup key while the subscription is paid or retrying", () => {
    expect(planOfSubscription(subscription())).toBe('pro');
    expect(planOfSubscription(subscription({ status: 'trialing' }, 'business'))).toBe('business');
    expect(planOfSubscription(subscription({ status: 'past_due' }))).toBe('pro');
  });

  it('drops to Free when the subscription is unpaid, canceled or incomplete', () => {
    for (const status of ['unpaid', 'canceled', 'incomplete', 'incomplete_expired', 'paused']) {
      expect(planOfSubscription(subscription({ status }, null))).toBe('free');
    }
  });

  it('throws on a price with no or an unknown lookup key', () => {
    expect(() => planOfSubscription(subscription({}, null))).toThrow(
      'subscription sub_1 has price lookup key null; expected pro or business',
    );
    expect(() => planOfSubscription(subscription({}, 'free'))).toThrow('lookup key free');
    expect(() => planOfSubscription(subscription({ items: { data: [] } }))).toThrow('lookup key null');
  });
});

describe('applyCheckoutSession', () => {
  it('throws when the session has no Stripe customer or no email, and refuses a reference that matches nobody', async () => {
    const sub = subscription();
    await expect(applyCheckoutSession(env.DB, session({ customer: null }), sub, NOW.toISOString())).rejects.toThrow(
      'has no Stripe customer',
    );
    await expect(applyCheckoutSession(env.DB, session({ customer_details: null }), sub, NOW.toISOString())).rejects.toThrow(
      'has no customer email',
    );
    await expect(applyCheckoutSession(env.DB, session({ client_reference_id: 'abc' }), sub, NOW.toISOString())).rejects.toThrow(
      'no customer has this client_reference_id',
    );
  });

  it('throws when the customer upsert returns no id', async () => {
    const db = { prepare: () => ({ bind: () => ({ first: async () => null }) }) } as unknown as D1Database;
    await expect(applyCheckoutSession(db, session(), subscription(), NOW.toISOString())).rejects.toThrow('returned no id');
  });
});

describe('handleStripeWebhook', () => {
  it('answers 405 to anything but POST and 400 to a bad signature', async () => {
    const get = await handleStripeWebhook(new Request('https://mndex.example/stripe/webhook'), env, NOW);
    expect(get.status).toBe(405);
    expect(get.headers.get('Allow')).toBe('POST');
    const payload = event('checkout.session.completed', session());
    expect((await deliver(payload, null)).status).toBe(400);
    expect(await (await deliver(payload, sign(payload, NOW_SECONDS - 3600))).json()).toEqual({ error: 'bad or expired Stripe-Signature' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('upgrades the customer whose upgrade token a checkout names, reading the plan from the subscription', async () => {
    const id = await createCustomer(env.DB, 'a@example.com', NOW.toISOString(), TOKEN);
    stripeHas(subscription({}, 'business'));
    const response = await deliver(event('checkout.session.completed', session({ client_reference_id: TOKEN })));
    expect(await response.json()).toEqual({ received: true });
    expect(await customerRow(id)).toEqual({ plan: 'business', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1' });
  });

  it('creates a paid customer for a checkout without a reference, once, however often it is delivered', async () => {
    stripeHas(subscription());
    const payload = event('checkout.session.completed', session());
    await deliver(payload);
    await deliver(payload);
    const rows = await env.DB.prepare('SELECT id, email, plan, stripe_customer_id FROM customers').all();
    expect(rows.results).toEqual([{ id: 1, email: 'buyer@example.com', plan: 'pro', stripe_customer_id: 'cus_1' }]);
  });

  it('never takes a guessable customer id as the reference: the checkout is acknowledged, logged and ignored', async () => {
    const id = await createCustomer(env.DB, 'a@example.com', NOW.toISOString(), TOKEN);
    stripeHas(subscription());
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await deliver(event('checkout.session.completed', session({ client_reference_id: String(id) })));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true, ignored: 'no customer has this client_reference_id' });
    expect(log.mock.calls).toEqual([['[mndex] stripe event evt_1 ignored: no customer has this client_reference_id']]);
    log.mockRestore();
    expect(await customerRow(id)).toEqual({ plan: 'free', stripe_customer_id: null, stripe_subscription_id: null });
    expect(await env.DB.prepare('SELECT count(*) AS n FROM customers').first('n')).toBe(1);
  });

  it('lets a Free customer who paid before relink to a new Stripe customer, but never a paying one', async () => {
    const id = await createCustomer(env.DB, 'a@example.com', NOW.toISOString(), TOKEN);
    await env.DB.prepare("UPDATE customers SET stripe_customer_id = 'cus_old', stripe_subscription_id = 'sub_old' WHERE id = ?")
      .bind(id)
      .run();
    stripeHas(subscription());
    await deliver(event('checkout.session.completed', session({ client_reference_id: TOKEN })));
    expect(await customerRow(id)).toEqual({ plan: 'pro', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1' });

    stripeHas(subscription({ id: 'sub_2', customer: 'cus_2' }, 'business'));
    const second = event('checkout.session.completed', session({ client_reference_id: TOKEN, customer: 'cus_2', subscription: 'sub_2' }));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await deliver(second);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true, ignored: `customer ${id} already pays through another subscription` });
    expect(log.mock.calls).toEqual([[`[mndex] stripe event evt_1 ignored: customer ${id} already pays through another subscription`]]);
    log.mockRestore();
    expect(await customerRow(id)).toEqual({ plan: 'pro', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1' });
  });

  it('never lets an old checkout, replayed, undo a newer subscription', async () => {
    const id = await createCustomer(env.DB, 'a@example.com', NOW.toISOString(), TOKEN);
    await env.DB.prepare("UPDATE customers SET plan = 'pro', stripe_customer_id = 'cus_2', stripe_subscription_id = 'sub_2' WHERE id = ?")
      .bind(id)
      .run();
    stripeHas(subscription({ status: 'canceled' }));
    const response = await deliver(event('checkout.session.completed', session({ client_reference_id: TOKEN })));
    expect(await response.json()).toEqual({ received: true });
    expect(await customerRow(id)).toEqual({ plan: 'pro', stripe_customer_id: 'cus_2', stripe_subscription_id: 'sub_2' });
  });

  it('ignores a checkout that is not a subscription', async () => {
    const response = await deliver(event('checkout.session.completed', session({ subscription: null })));
    expect(await response.json()).toEqual({ received: true, ignored: 'not a subscription checkout' });
  });

  it('follows the subscription as Stripe has it now, dropping to Free when it ends or stops being paid', async () => {
    stripeHas(subscription());
    await deliver(event('checkout.session.completed', session()));
    stripeHas(subscription({}, 'business'));
    await deliver(event('customer.subscription.updated', subscription()));
    expect(await customerRow(1)).toMatchObject({ plan: 'business' });
    stripeHas(subscription({ status: 'unpaid' }));
    await deliver(event('customer.subscription.updated', subscription({ status: 'unpaid' })));
    expect(await customerRow(1)).toMatchObject({ plan: 'free' });
    stripeHas(subscription({ status: 'canceled' }));
    expect(await (await deliver(event('customer.subscription.deleted', subscription({ status: 'canceled' })))).json()).toEqual({
      received: true,
    });
    expect(await customerRow(1)).toEqual({ plan: 'free', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1' });
    const late = await deliver(event('customer.subscription.updated', subscription({ status: 'active' }, 'business')));
    expect(await late.json()).toEqual({ received: true });
    expect(await customerRow(1)).toMatchObject({ plan: 'free' });
  });

  it('switches the plan when the customer changes it in the billing portal, on the same subscription', async () => {
    stripeHas(subscription());
    await deliver(event('checkout.session.completed', session()));
    expect(await customerRow(1)).toMatchObject({ plan: 'pro' });
    stripeHas(subscription({}, 'business'));
    const response = await deliver(event('customer.subscription.updated', subscription({}, 'business')));
    expect(await response.json()).toEqual({ received: true });
    expect(await customerRow(1)).toEqual({ plan: 'business', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1' });
  });

  it('acknowledges and logs an event for an old subscription or an unknown customer', async () => {
    stripeHas(subscription());
    await deliver(event('checkout.session.completed', session()));
    stripeHas(subscription({ id: 'sub_old', status: 'canceled' }));
    stripeHas(subscription({ id: 'sub_3', customer: 'cus_unknown' }));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const old = await deliver(event('customer.subscription.deleted', subscription({ id: 'sub_old' })));
    expect(old.status).toBe(200);
    expect(await old.json()).toEqual({ received: true, ignored: 'no customer has this subscription' });
    await deliver(event('customer.subscription.updated', subscription({ id: 'sub_3', customer: 'cus_unknown' })));
    expect(log).toHaveBeenCalledWith('[mndex] stripe event evt_1 ignored: no customer has this subscription');
    expect(log).toHaveBeenCalledTimes(2);
    log.mockRestore();
    expect(await customerRow(1)).toMatchObject({ plan: 'pro' });
  });

  it('fails, so Stripe retries, when the Stripe API cannot be reached', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(deliver(event('customer.subscription.updated', subscription()))).rejects.toThrow('fetch failed');
    fetchMock.mockResolvedValueOnce(Response.json({ error: { message: 'busy' } }, { status: 503 }));
    await expect(deliver(event('checkout.session.completed', session()))).rejects.toThrow('answered 503: busy');
  });

  it('acknowledges other event types without acting on them', async () => {
    const response = await deliver(event('invoice.paid', { id: 'in_1' }));
    expect(await response.json()).toEqual({ received: true, ignored: 'event type invoice.paid' });
  });
});

describe('handleWelcome', () => {
  const welcome = (query: string, method = 'GET') =>
    handleWelcome(
      new Request(`https://mndex.example/welcome${query}`, { method }),
      new URL(`https://mndex.example/welcome${query}`),
      env,
      NOW,
    );
  const count = (table: string) => env.DB.prepare(`SELECT count(*) AS n FROM ${table}`).first('n');

  it('creates nothing on GET or HEAD: it shows a button that POSTs the same checkout', async () => {
    stripeHas(subscription(), session());
    for (const method of ['GET', 'HEAD']) {
      const response = await welcome('?session_id=cs_test_1', method);
      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
    }
    const html = await (await welcome('?session_id=cs_test_1')).text();
    expect(html).toContain(
      '<form method="post" action="/welcome?session_id=cs_test_1"><button type="submit">Show my API key</button></form>',
    );
    expect(html).not.toContain('mndex_');
    expect(await count('customers')).toBe(0);
    expect(await count('api_keys')).toBe(0);
  });

  it('shows a new paid customer their key once, on POST, privately, with the connector URL', async () => {
    stripeHas(subscription(), session());
    const first = await welcome('?session_id=cs_test_1', 'POST');
    expect(first.status).toBe(200);
    expect(first.headers.get('Cache-Control')).toBe('no-store');
    expect(first.headers.get('Referrer-Policy')).toBe('no-referrer');
    const html = await first.text();
    const key = /<pre>(mndex_[\w-]+)<\/pre>/.exec(html)?.[1] ?? '';
    expect(html).toContain(`https://mndex.example/mcp/k/${key}`);
    expect(html).not.toContain('Subscribe');
    expect(
      await env.DB.prepare('SELECT customer_id FROM api_keys WHERE key_hash = ?')
        .bind(await hashApiKey(key))
        .first(),
    ).toEqual({
      customer_id: 1,
    });
    expect(await customerRow(1)).toMatchObject({ plan: 'pro' });

    const again = await (await welcome('?session_id=cs_test_1', 'POST')).text();
    expect(again).toContain('You are on Pro');
    expect(again).toContain('is never shown again');
    expect(again).not.toContain('mndex_');
  });

  it('upgrades an existing customer without showing or creating a key', async () => {
    const id = await createCustomer(env.DB, 'a@example.com', NOW.toISOString(), TOKEN);
    await createApiKey(env.DB, id, NOW.toISOString());
    stripeHas(subscription(), session({ client_reference_id: TOKEN }));
    const html = await (await welcome('?session_id=cs_test_1')).text();
    expect(html).toContain('You are on Pro');
    expect(html).toContain('Keep using your existing API key');
    expect(await count('api_keys')).toBe(1);
    expect(await customerRow(id)).toMatchObject({ plan: 'pro' });
  });

  it('shows the plan the customer is on when an old checkout is replayed', async () => {
    const id = await createCustomer(env.DB, 'a@example.com', NOW.toISOString(), TOKEN);
    await env.DB.prepare(
      "UPDATE customers SET plan = 'business', stripe_customer_id = 'cus_2', stripe_subscription_id = 'sub_2' WHERE id = ?",
    )
      .bind(id)
      .run();
    stripeHas(subscription({ status: 'canceled' }), session({ client_reference_id: TOKEN }));
    expect(await (await welcome('?session_id=cs_test_1')).text()).toContain('You are on Business');
  });

  it('says the account already has a plan, and points to /billing, when a paying customer checks out again', async () => {
    const id = await createCustomer(env.DB, 'a@example.com', NOW.toISOString(), TOKEN);
    await env.DB.prepare("UPDATE customers SET plan = 'pro', stripe_customer_id = 'cus_2', stripe_subscription_id = 'sub_2' WHERE id = ?")
      .bind(id)
      .run();
    stripeHas(subscription({}, 'business'), session({ client_reference_id: TOKEN }));
    const response = await welcome('?session_id=cs_test_1');
    expect(response.status).toBe(409);
    const html = await response.text();
    expect(html).toContain('Your account already has a plan');
    expect(html).toContain('<a href="/billing">/billing</a>');
    expect(await customerRow(id)).toEqual({ plan: 'pro', stripe_customer_id: 'cus_2', stripe_subscription_id: 'sub_2' });
  });

  it('says no account matches when the reference names nobody', async () => {
    stripeHas(subscription(), session({ client_reference_id: 'nobody' }));
    const response = await welcome('?session_id=cs_test_1');
    expect(response.status).toBe(404);
    expect(await response.text()).toContain('No account matches this checkout');
    expect(await count('customers')).toBe(0);
  });

  it('refuses a missing, malformed, unknown or unfinished checkout', async () => {
    expect((await welcome('')).status).toBe(400);
    expect((await welcome('?session_id=cs_<script>')).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await welcome('?session_id=cs_test_missing')).status).toBe(404);
    stripeHas(subscription(), session({ status: 'open' }));
    expect((await welcome('?session_id=cs_test_1', 'POST')).status).toBe(409);
    stripeHas(subscription(), session({ subscription: null }));
    expect((await welcome('?session_id=cs_test_1', 'POST')).status).toBe(409);
    expect(await count('customers')).toBe(0);
  });

  it('answers 405 to other methods', async () => {
    const response = await welcome('?session_id=cs_test_1', 'PUT');
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('GET, HEAD, POST');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('throws when Stripe fails', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: { message: 'Invalid API Key' } }, { status: 401 }));
    await expect(welcome('?session_id=cs_test_1')).rejects.toThrow('answered 401: Invalid API Key');
    stripeObjects['/v1/checkout/sessions/cs_test_1'] = { status: 200, body: session() };
    await expect(welcome('?session_id=cs_test_1', 'POST')).rejects.toThrow('Stripe GET /subscriptions/sub_1 answered 404');
  });
});
