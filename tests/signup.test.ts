import { beforeEach, describe, expect, it } from 'vitest';
import { hashApiKey } from '../src/billing/keys.js';
import { resolveCaller } from '../src/billing/metering.js';
import { handleSignup, SIGNUPS_PER_IP_PER_DAY } from '../src/billing/signup.js';
import type { Env } from '../src/env.js';
import { createTestDb } from './d1.js';

let env: Env;
const URL_ = new URL('https://mndex.example/signup');
const NOW = new Date('2026-12-07T12:00:00Z');

beforeEach(() => {
  env = { DB: createTestDb(), PRO_PAYMENT_LINK: 'https://buy.stripe.com/pro', BUSINESS_PAYMENT_LINK: '' } as Env;
});

const post = (body: string, ip = '203.0.113.9', type = 'application/x-www-form-urlencoded') =>
  handleSignup(new Request(URL_, { method: 'POST', body, headers: { 'Content-Type': type, 'CF-Connecting-IP': ip } }), env, URL_, NOW);

describe('signup', () => {
  it('shows the form, never cached', async () => {
    const response = await handleSignup(new Request(URL_), env, URL_, NOW);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.text()).toContain('<input type="email" name="email" required maxlength="254">');
  });

  it('creates a Free customer and shows its working key once, with upgrade links for that customer', async () => {
    const response = await post('email=+ann%40example.com+');
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
    const html = await response.text();
    const key = /<pre>(mndex_[\w-]+)<\/pre>/.exec(html)?.[1] ?? '';
    expect(html).toContain(`https://mndex.example/mcp/k/${key}`);
    const customer = await env.DB.prepare('SELECT id, email, plan, upgrade_token FROM customers').first<{
      id: number;
      email: string;
      plan: string;
      upgrade_token: string;
    }>();
    expect(customer).toMatchObject({ email: 'ann@example.com', plan: 'free', upgrade_token: expect.stringMatching(/^[\w-]{43}$/) });
    expect(html).toContain(`<a href="https://buy.stripe.com/pro?client_reference_id=${customer?.upgrade_token}">Subscribe</a>`);
    const caller = await resolveCaller(env.DB, new Request('https://mndex.example/mcp'), new URL(`https://mndex.example/mcp/k/${key}`));
    expect(caller).toMatchObject({ customerId: customer?.id, plan: { id: 'free' } });
  });

  it('accepts a multipart form', async () => {
    const form = new FormData();
    form.set('email', 'bo@example.com');
    const response = await handleSignup(new Request(URL_, { method: 'POST', body: form }), env, URL_, NOW);
    expect(response.status).toBe(200);
    expect(await env.DB.prepare('SELECT email FROM customers').first('email')).toBe('bo@example.com');
  });

  it.each([
    ['a bad email', 'email=not-an-email', undefined],
    ['no email field', 'name=x', undefined],
    ['an email too long', `email=${'a'.repeat(250)}%40example.com`, undefined],
    ['a JSON body', '{"email":"a@example.com"}', 'application/json'],
    ['a malformed multipart body', 'not multipart', 'multipart/form-data; boundary=x'],
  ])('refuses %s with the form again and creates nothing', async (_, body, type) => {
    const response = await post(body, undefined, type);
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('Enter a valid email address.');
    expect(await env.DB.prepare('SELECT count(*) AS n FROM customers').first('n')).toBe(0);
    expect(await env.DB.prepare('SELECT count(*) AS n FROM usage').first('n')).toBe(0);
  });

  it('refuses a POST with no body or Content-Type', async () => {
    const response = await handleSignup(new Request(URL_, { method: 'POST' }), env, URL_, NOW);
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('Enter a valid email address.');
    expect(await env.DB.prepare('SELECT count(*) AS n FROM customers').first('n')).toBe(0);
  });

  it(`allows ${SIGNUPS_PER_IP_PER_DAY} signups a day per IP, counted under a hashed IP`, async () => {
    for (let i = 0; i < SIGNUPS_PER_IP_PER_DAY; i++) expect((await post(`email=u${i}%40example.com`)).status).toBe(200);
    const refused = await post('email=more%40example.com');
    expect(refused.status).toBe(429);
    expect(await refused.text()).toContain('Try again tomorrow');
    expect((await post('email=other%40example.com', '198.51.100.1')).status).toBe(200);
    expect(await env.DB.prepare('SELECT count(*) AS n FROM customers').first('n')).toBe(SIGNUPS_PER_IP_PER_DAY + 1);
    const usage = await env.DB.prepare('SELECT calls FROM usage WHERE subject = ? AND day = ?')
      .bind(`signup:${await hashApiKey('203.0.113.9')}`, '2026-12-07')
      .first('calls');
    expect(usage).toBe(SIGNUPS_PER_IP_PER_DAY);
  });

  it('counts signups from one IPv6 /64 together, so rotating addresses in it does not reset the limit', async () => {
    for (let i = 0; i < SIGNUPS_PER_IP_PER_DAY; i++)
      expect((await post(`email=v${i}%40example.com`, `2001:db8:5:6::${i + 1}`)).status).toBe(200);
    expect((await post('email=more%40example.com', '2001:db8:5:6:aaaa::9')).status).toBe(429);
  });

  it('counts calls without CF-Connecting-IP under one unknown address', async () => {
    const response = await handleSignup(
      new Request(URL_, {
        method: 'POST',
        body: 'email=x%40example.com',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      }),
      env,
      URL_,
      NOW,
    );
    expect(response.status).toBe(200);
    expect(await env.DB.prepare('SELECT subject FROM usage').first('subject')).toBe(`signup:${await hashApiKey('unknown')}`);
  });

  it('answers 405 for other methods', async () => {
    const response = await handleSignup(new Request(URL_, { method: 'PUT' }), env, URL_, NOW);
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('GET, HEAD, POST');
  });
});
