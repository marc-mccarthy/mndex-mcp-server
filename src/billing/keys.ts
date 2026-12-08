import { planFor } from './plans.js';

const KEY_PREFIX = 'mndex_';
const KEY_BYTES = 32;
const SHOWN_PREFIX_LENGTH = 12;
const UPGRADE_TOKEN_BYTES = 32;

export interface NewApiKey {
  id: number;
  key: string;
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}

export function generateApiKey(): string {
  return KEY_PREFIX + base64Url(crypto.getRandomValues(new Uint8Array(KEY_BYTES)));
}

// Names the customer in a Payment Link's client_reference_id; random, so nobody can upgrade or relink another account.
export function generateUpgradeToken(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(UPGRADE_TOKEN_BYTES)));
}

export async function hashApiKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function createCustomer(db: D1Database, email: string, now: string, upgradeToken = generateUpgradeToken()): Promise<number> {
  const id = await db
    .prepare("INSERT INTO customers (email, plan, upgrade_token, created_at, updated_at) VALUES (?, 'free', ?, ?, ?) RETURNING id")
    .bind(email, upgradeToken, now, now)
    .first<number>('id');
  if (id === null) throw new Error('customer insert returned no id');
  return id;
}

// countSql counts the customer's (?1) keys that the limit applies to; one statement, so concurrent requests cannot both pass it.
async function insertKeyUnder(db: D1Database, customerId: number, now: string, countSql: string, limit: number): Promise<NewApiKey | null> {
  const key = generateApiKey();
  const id = await db
    .prepare(
      `INSERT INTO api_keys (customer_id, key_hash, key_prefix, created_at)
       SELECT ?1, ?2, ?3, ?4 WHERE (${countSql}) < ?5 RETURNING id`,
    )
    .bind(customerId, await hashApiKey(key), key.slice(0, SHOWN_PREFIX_LENGTH), now, limit)
    .first<number>('id');
  return id === null ? null : { id, key };
}

export async function createApiKey(db: D1Database, customerId: number, now: string): Promise<NewApiKey> {
  const planId = await db.prepare('SELECT plan FROM customers WHERE id = ?').bind(customerId).first<string>('plan');
  if (planId === null) throw new Error(`no customer ${customerId}`);
  const plan = planFor(planId);
  const created = await insertKeyUnder(
    db,
    customerId,
    now,
    'SELECT count(*) FROM api_keys WHERE customer_id = ?1 AND revoked_at IS NULL',
    plan.apiKeys,
  );
  if (created === null) throw new Error(`the ${plan.name} plan allows ${plan.apiKeys} API key(s)`);
  return created;
}

// The customer's first key ever, or null once any key (even a revoked one) exists.
export const createFirstApiKey = (db: D1Database, customerId: number, now: string) =>
  insertKeyUnder(db, customerId, now, 'SELECT count(*) FROM api_keys WHERE customer_id = ?1', 1);
