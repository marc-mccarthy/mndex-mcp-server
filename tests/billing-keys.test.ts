import { describe, expect, it } from 'vitest';
import { createApiKey, createCustomer, createFirstApiKey, generateApiKey, generateUpgradeToken, hashApiKey } from '../src/billing/keys.js';
import { PLANS, planFor } from '../src/billing/plans.js';
import { createTestDb } from './d1.js';

const NOW = '2026-12-07T00:00:00Z';

describe('plans', () => {
  it('match the paid-launch price and limit table', () => {
    expect(
      Object.values(PLANS).map((plan) => [plan.name, plan.priceCentsPerMonth, plan.callsPerDay, plan.watchItems, plan.apiKeys]),
    ).toEqual([
      ['Free', 0, 25, 0, 1],
      ['Pro', 2900, 2000, 250, 1],
      ['Business', 9900, 20000, 2500, 5],
    ]);
  });

  it('look a plan up by id and refuse an unknown one', () => {
    expect(planFor('pro')).toBe(PLANS.pro);
    expect(() => planFor('toString')).toThrow('unknown plan: toString');
  });
});

describe('api keys', () => {
  it('are mndex_ plus 32 random bytes in base64url', () => {
    const key = generateApiKey();
    expect(key).toMatch(/^mndex_[A-Za-z0-9_-]{43}$/);
    expect(generateApiKey()).not.toBe(key);
  });

  it('give each customer its own upgrade token of 32 random bytes in base64url', async () => {
    const db = createTestDb();
    await createCustomer(db, 'a@example.com', NOW);
    await createCustomer(db, 'b@example.com', NOW);
    await createCustomer(db, 'c@example.com', NOW, 'chosen-token');
    const { results } = await db.prepare('SELECT upgrade_token FROM customers ORDER BY id').all<{ upgrade_token: string }>();
    const [first, second, chosen] = results.map((row) => row.upgrade_token);
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(second).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(second).not.toBe(first);
    expect(chosen).toBe('chosen-token');
    expect(generateUpgradeToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('hash to the SHA-256 hex digest', async () => {
    expect(await hashApiKey('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('are stored only as a hash and a short prefix', async () => {
    const db = createTestDb();
    const customerId = await createCustomer(db, 'a@example.com', NOW);
    const { id, key } = await createApiKey(db, customerId, NOW);
    const row = await db.prepare('SELECT * FROM api_keys WHERE id = ?').bind(id).first();
    expect(row).toEqual({
      id,
      customer_id: customerId,
      key_hash: await hashApiKey(key),
      key_prefix: key.slice(0, 12),
      created_at: NOW,
      revoked_at: null,
    });
    expect(JSON.stringify(await db.prepare('SELECT * FROM api_keys').all())).not.toContain(key.slice(12));
  });

  it('stop at the plan key limit, not counting revoked keys', async () => {
    const db = createTestDb();
    const customerId = await createCustomer(db, 'a@example.com', NOW);
    const first = await createApiKey(db, customerId, NOW);
    await expect(createApiKey(db, customerId, NOW)).rejects.toThrow('the Free plan allows 1 API key(s)');
    await db.prepare('UPDATE api_keys SET revoked_at = ? WHERE id = ?').bind(NOW, first.id).run();
    await createApiKey(db, customerId, NOW);
    await db.prepare("UPDATE customers SET plan = 'business' WHERE id = ?").bind(customerId).run();
    for (let index = 0; index < 4; index += 1) await createApiKey(db, customerId, NOW);
    await expect(createApiKey(db, customerId, NOW)).rejects.toThrow('the Business plan allows 5 API key(s)');
  });

  it('give a customer their first key only once, even after it is revoked', async () => {
    const db = createTestDb();
    const customerId = await createCustomer(db, 'a@example.com', NOW);
    const first = await createFirstApiKey(db, customerId, NOW);
    expect(first?.key).toMatch(/^mndex_/);
    expect(await createFirstApiKey(db, customerId, NOW)).toBeNull();
    await db.prepare('UPDATE api_keys SET revoked_at = ? WHERE customer_id = ?').bind(NOW, customerId).run();
    expect(await createFirstApiKey(db, customerId, NOW)).toBeNull();
  });

  it('need an existing customer', async () => {
    await expect(createApiKey(createTestDb(), 99, NOW)).rejects.toThrow('no customer 99');
  });

  it('throw when the customer insert returns no id', async () => {
    const db = { prepare: () => ({ bind: () => ({ first: async () => null }) }) } as unknown as D1Database;
    await expect(createCustomer(db, 'a@example.com', NOW)).rejects.toThrow('customer insert returned no id');
  });
});

describe('billing tables', () => {
  it('create a Free customer and reject an unknown plan', async () => {
    const db = createTestDb();
    const id = await createCustomer(db, 'a@example.com', NOW);
    expect(await db.prepare('SELECT plan FROM customers WHERE id = ?').bind(id).first('plan')).toBe('free');
    await expect(db.prepare("UPDATE customers SET plan = 'gold' WHERE id = ?").bind(id).run()).rejects.toThrow(/CHECK constraint failed/);
  });

  it('count usage once per subject and day', async () => {
    const db = createTestDb();
    const add = db.prepare(
      'INSERT INTO usage (subject, day, calls) VALUES (?, ?, 1) ON CONFLICT (subject, day) DO UPDATE SET calls = calls + 1',
    );
    await add.bind('customer:1', '2026-12-07').run();
    await add.bind('customer:1', '2026-12-07').run();
    expect(await db.prepare('SELECT calls FROM usage').first('calls')).toBe(2);
  });

  it('keep one watch item per kind, value and place, and drop them with the customer', async () => {
    const db = createTestDb();
    const id = await createCustomer(db, 'a@example.com', NOW);
    const watch = db.prepare(
      "INSERT INTO watch_items (customer_id, kind, value, county, city, created_at) VALUES (?, ?, 'roof', NULL, NULL, ?)",
    );
    await watch.bind(id, 'bid_search', NOW).run();
    await expect(watch.bind(id, 'bid_search', NOW).run()).rejects.toThrow(/UNIQUE/);
    await expect(watch.bind(id, 'bid', NOW).run()).rejects.toThrow(/CHECK constraint failed/);
    await createApiKey(db, id, NOW);
    await db.prepare('DELETE FROM customers WHERE id = ?').bind(id).run();
    expect(await db.prepare('SELECT (SELECT count(*) FROM watch_items) + (SELECT count(*) FROM api_keys) AS n').first('n')).toBe(0);
  });
});
