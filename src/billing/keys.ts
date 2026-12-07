import { planFor } from './plans.js';

const KEY_PREFIX = 'mndex_';
const KEY_BYTES = 32;
const SHOWN_PREFIX_LENGTH = 12;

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

export async function hashApiKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function createCustomer(db: D1Database, email: string, now: string): Promise<number> {
  const id = await db
    .prepare("INSERT INTO customers (email, plan, created_at, updated_at) VALUES (?, 'free', ?, ?) RETURNING id")
    .bind(email, now, now)
    .first<number>('id');
  if (id === null) throw new Error('customer insert returned no id');
  return id;
}

export async function createApiKey(db: D1Database, customerId: number, now: string): Promise<NewApiKey> {
  const planId = await db.prepare('SELECT plan FROM customers WHERE id = ?').bind(customerId).first<string>('plan');
  if (planId === null) throw new Error(`no customer ${customerId}`);
  const plan = planFor(planId);
  const key = generateApiKey();
  // One statement, so two concurrent requests cannot both pass the key limit.
  const id = await db
    .prepare(
      `INSERT INTO api_keys (customer_id, key_hash, key_prefix, created_at)
       SELECT ?1, ?2, ?3, ?4 WHERE (SELECT count(*) FROM api_keys WHERE customer_id = ?1 AND revoked_at IS NULL) < ?5
       RETURNING id`,
    )
    .bind(customerId, await hashApiKey(key), key.slice(0, SHOWN_PREFIX_LENGTH), now, plan.apiKeys)
    .first<number>('id');
  if (id === null) throw new Error(`the ${plan.name} plan allows ${plan.apiKeys} API key(s)`);
  return { id, key };
}
