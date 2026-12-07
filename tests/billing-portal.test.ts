import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiKey, createCustomer } from '../src/billing/keys.js';
import { handleBilling } from '../src/billing/portal.js';
import type { Env } from '../src/env.js';
import { createTestDb } from './d1.js';

const NOW = '2026-12-07T12:00:00Z';
const URL_ = new URL('https://mndex.example/billing');
const PORTAL_URL = 'https://billing.stripe.com/p/session/test_1';

let env: Env;
const fetchMock = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) => Response.json({ url: PORTAL_URL }));

beforeEach(() => {
  env = {
    DB: createTestDb(),
    STRIPE_SECRET_KEY: 'sk_test_123',
    PRO_PAYMENT_LINK: 'https://buy.stripe.com/pro',
    BUSINESS_PAYMENT_LINK: 'https://buy.stripe.com/biz',
  } as Env;
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function customerWithKey(plan: string, stripeCustomer: string | null = null): Promise<string> {
  const id = await createCustomer(env.DB, 'a@example.com', NOW, 'upgrade-token-a');
  const { key } = await createApiKey(env.DB, id, NOW);
  await env.DB.prepare('UPDATE customers SET plan = ?, stripe_customer_id = ? WHERE id = ?').bind(plan, stripeCustomer, id).run();
  return key;
}

const post = (body: string, type = 'application/x-www-form-urlencoded') =>
  handleBilling(new Request(URL_, { method: 'POST', body, headers: { 'Content-Type': type } }), env, URL_);

describe('/billing', () => {
  it('shows a POST form for the key, never reading a key from the query', async () => {
    const key = await customerWithKey('pro', 'cus_1');
    const url = new URL(`https://mndex.example/billing?key=${key}`);
    const response = await handleBilling(new Request(url), env, url);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.text()).toContain('<form method="post" action="/billing">');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends a paying customer to a Stripe billing portal session for their Stripe customer, returning to the site's root", async () => {
    const key = await customerWithKey('pro', 'cus_1');
    const response = await post(`key=${encodeURIComponent(` ${key} `)}`);
    expect(response.status).toBe(303);
    expect(response.headers.get('Location')).toBe(PORTAL_URL);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://api.stripe.com/v1/billing_portal/sessions');
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(String(init.body)).toBe('customer=cus_1&return_url=https%3A%2F%2Fmndex.example%2F');
  });

  it('shows a Free customer Subscribe links for their own key, never a portal', async () => {
    const key = await customerWithKey('free');
    const response = await post(`key=${key}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
    const html = await response.text();
    expect(html).toContain('<a href="https://buy.stripe.com/pro?client_reference_id=upgrade-token-a">Subscribe</a>');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses an unknown or revoked key, and a missing one', async () => {
    const key = await customerWithKey('pro', 'cus_1');
    expect((await post('key=mndex_nope')).status).toBe(403);
    await env.DB.prepare('UPDATE api_keys SET revoked_at = ?').bind(NOW).run();
    const revoked = await post(`key=${key}`);
    expect(revoked.status).toBe(403);
    expect(await revoked.text()).toContain('No active API key matches');
    expect((await post('key=+')).status).toBe(400);
    expect((await post('{"key":"x"}', 'application/json')).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('throws when a paid customer has no Stripe customer, a Free one has no upgrade token, or Stripe fails', async () => {
    const key = await customerWithKey('business');
    await expect(post(`key=${key}`)).rejects.toThrow('customer 1 is on business with no Stripe customer');
    await env.DB.prepare("UPDATE customers SET plan = 'free', upgrade_token = NULL").run();
    await expect(post(`key=${key}`)).rejects.toThrow('customer 1 has no upgrade token');
    await env.DB.prepare("UPDATE customers SET plan = 'pro', stripe_customer_id = 'cus_1'").run();
    fetchMock.mockResolvedValueOnce(Response.json({ error: { message: 'No configuration provided' } }, { status: 400 }));
    await expect(post(`key=${key}`)).rejects.toThrow('answered 400: No configuration provided');
  });

  it('answers 405 to other methods', async () => {
    const response = await handleBilling(new Request(URL_, { method: 'PUT' }), env, URL_);
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('GET, HEAD, POST');
  });
});
