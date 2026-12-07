import { describe, expect, it } from 'vitest';
import { createApiKey, createCustomer, hashApiKey } from '../src/billing/keys.js';
import { type Caller, meterCall, resolveCaller } from '../src/billing/metering.js';
import { PLANS } from '../src/billing/plans.js';
import { createTestDb } from './d1.js';

const NOW = '2026-12-07T00:00:00Z';
const UPGRADE = 'https://mndex.example/';

function request(path: string, headers: Record<string, string> = {}) {
  const url = new URL(`https://mndex.example${path}`);
  return { request: new Request(url, { headers }), url };
}

async function withKey() {
  const db = createTestDb();
  const customerId = await createCustomer(db, 'a@example.com', NOW);
  const { id, key } = await createApiKey(db, customerId, NOW);
  return { db, customerId, keyId: id, key };
}

async function caller(db: D1Database, path: string, headers?: Record<string, string>) {
  const { request: req, url } = request(path, headers);
  return resolveCaller(db, req, url);
}

async function errorOf(response: Caller | Response) {
  expect(response).toBeInstanceOf(Response);
  const res = response as Response;
  expect(res.status).toBe(401);
  expect(res.headers.get('WWW-Authenticate')).toBe('Bearer');
  return ((await res.json()) as { error: string }).error;
}

describe('resolveCaller', () => {
  it('meters a call without a key as Free, by a hash of the IP', async () => {
    expect(await caller(createTestDb(), '/mcp', { 'CF-Connecting-IP': '203.0.113.9' })).toEqual({
      subject: `ip:${await hashApiKey('203.0.113.9')}`,
      customerId: null,
      plan: PLANS.free,
    });
    expect(await caller(createTestDb(), '/mcp')).toEqual({
      subject: `ip:${await hashApiKey('unknown')}`,
      customerId: null,
      plan: PLANS.free,
    });
  });

  it('meters every IPv6 address in one /64 as one caller, since one subscriber holds the whole /64', async () => {
    const db = createTestDb();
    const subject = `ip:${await hashApiKey('2001:db8:0:1::/64')}`;
    for (const ip of ['2001:db8::1:0:0:0:1', '2001:0DB8:0000:0001:ffff:1:2:3', '2001:db8:0:1::abcd', '2001:db8:0:1::']) {
      expect(await caller(db, '/mcp', { 'CF-Connecting-IP': ip })).toMatchObject({ subject });
    }
    expect(await caller(db, '/mcp', { 'CF-Connecting-IP': '2001:db8:0:2::1' })).not.toMatchObject({ subject });
    expect(await caller(db, '/mcp', { 'CF-Connecting-IP': '::1' })).toMatchObject({ subject: `ip:${await hashApiKey('0:0:0:0::/64')}` });
  });

  it('finds the customer and plan from a Bearer key or a /mcp/k/ path key', async () => {
    const { db, customerId, key } = await withKey();
    await db.prepare("UPDATE customers SET plan = 'pro' WHERE id = ?").bind(customerId).run();
    const expected = { subject: `customer:${customerId}`, customerId, plan: PLANS.pro };
    expect(await caller(db, '/mcp', { Authorization: `Bearer ${key}` })).toEqual(expected);
    expect(await caller(db, `/mcp/k/${key}`)).toEqual(expected);
  });

  it('prefers the header to the path key', async () => {
    const { db, key } = await withKey();
    expect(await errorOf(await caller(db, `/mcp/k/${key}`, { Authorization: 'Bearer mndex_other' }))).toBe('unknown or revoked API key');
  });

  it('answers 401 for an unknown, revoked or malformed key', async () => {
    const { db, keyId, key } = await withKey();
    expect(await errorOf(await caller(db, '/mcp/k/mndex_nope'))).toBe('unknown or revoked API key');
    expect(await errorOf(await caller(db, '/mcp/k/%E0%A4%A'))).toBe('unknown or revoked API key');
    expect(await errorOf(await caller(db, '/mcp', { Authorization: `Basic ${key}` }))).toBe(
      'the Authorization header must be "Bearer <key>"',
    );
    await db.prepare('UPDATE api_keys SET revoked_at = ? WHERE id = ?').bind(NOW, keyId).run();
    expect(await errorOf(await caller(db, '/mcp', { Authorization: `Bearer ${key}` }))).toBe('unknown or revoked API key');
  });
});

describe('meterCall', () => {
  const free: Caller = { subject: 'customer:1', customerId: 1, plan: PLANS.free };

  it('allows the plan limit each UTC day, then refuses with the limit, reset time and upgrade link', async () => {
    const db = createTestDb();
    const now = new Date('2026-12-07T23:59:00Z');
    for (let call = 0; call < 25; call += 1) expect(await meterCall(db, free, now, UPGRADE)).toBeNull();
    expect(await meterCall(db, free, now, UPGRADE)).toEqual({
      isError: true,
      content: [
        {
          type: 'text',
          text: 'Daily limit reached: the Free plan allows 25 tool calls a day. It resets at 2026-12-08T00:00:00.000Z. Upgrade for more: https://mndex.example/',
        },
      ],
    });
    expect(await db.prepare('SELECT calls FROM usage').first('calls')).toBe(25);
    expect(await meterCall(db, free, new Date('2026-12-08T00:00:00Z'), UPGRADE)).toBeNull();
  });

  it('counts each subject apart', async () => {
    const db = createTestDb();
    const now = new Date(NOW);
    for (let call = 0; call < 25; call += 1) await meterCall(db, free, now, UPGRADE);
    expect(await meterCall(db, { subject: 'customer:2', customerId: 2, plan: PLANS.free }, now, UPGRADE)).toBeNull();
    expect(await meterCall(db, { ...free, plan: PLANS.pro }, now, UPGRADE)).toBeNull();
  });
});
