import type { CallToolResult } from '@modelcontextprotocol/server';
import { errorResult } from '../tools/result.js';
import { hashApiKey } from './keys.js';
import { PLANS, type Plan, planFor } from './plans.js';

export const MCP_PATH = '/mcp';
export const KEY_PATH_PREFIX = '/mcp/k/';

export interface Caller {
  subject: string;
  customerId: number | null;
  plan: Plan;
}

export type Meter = () => Promise<CallToolResult | null>;

export interface Access {
  caller: Caller;
  meter: Meter;
  upgradeUrl: string;
}

const unauthorized = (message: string) => Response.json({ error: message }, { status: 401, headers: { 'WWW-Authenticate': 'Bearer' } });

function keyFrom(request: Request, url: URL): string | null | Response {
  const header = request.headers.get('Authorization');
  if (header !== null) {
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    return match === null ? unauthorized('the Authorization header must be "Bearer <key>"') : match[1];
  }
  return url.pathname.startsWith(KEY_PATH_PREFIX) ? url.pathname.slice(KEY_PATH_PREFIX.length) : null;
}

function ipv6Network(address: string): string {
  const [head, tail] = address.split('::');
  const left = head === '' ? [] : head.split(':');
  const right = tail === undefined || tail === '' ? [] : tail.split(':');
  const zeros = tail === undefined ? [] : Array<string>(8 - left.length - right.length).fill('0');
  const groups = [...left, ...zeros, ...right].slice(0, 4).map((group) => Number.parseInt(group, 16).toString(16));
  return `${groups.join(':')}::/64`;
}

// The address a daily limit counts against. Cloudflare sets CF-Connecting-IP; a client cannot forge it. One IPv6
// subscriber holds a whole /64, so it counts as one address.
export function clientAddress(request: Request): string {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  return /^[0-9a-f:]+$/i.test(ip) && ip.includes(':') ? ipv6Network(ip) : ip;
}

interface Customer {
  id: number;
  plan: string;
}

const customerCaller = (customer: Customer): Caller => ({
  subject: `customer:${customer.id}`,
  customerId: customer.id,
  plan: planFor(customer.plan),
});

export async function customerForKey(db: D1Database, key: string): Promise<Customer | null> {
  return db
    .prepare(
      `SELECT customers.id, customers.plan FROM api_keys JOIN customers ON customers.id = api_keys.customer_id
       WHERE api_keys.key_hash = ? AND api_keys.revoked_at IS NULL`,
    )
    .bind(await hashApiKey(key))
    .first<Customer>();
}

// An OAuth token names a customer, not a key: it stays good while the customer has any active key.
export async function callerForCustomer(db: D1Database, customerId: number): Promise<Caller | null> {
  const customer = await db
    .prepare(
      `SELECT id, plan FROM customers
       WHERE id = ? AND EXISTS (SELECT 1 FROM api_keys WHERE customer_id = customers.id AND revoked_at IS NULL)`,
    )
    .bind(customerId)
    .first<Customer>();
  return customer === null ? null : customerCaller(customer);
}

export async function resolveCaller(db: D1Database, request: Request, url: URL): Promise<Caller | Response> {
  const key = keyFrom(request, url);
  if (key instanceof Response) return key;
  if (key === null) return { subject: `ip:${await hashApiKey(clientAddress(request))}`, customerId: null, plan: PLANS.free };
  const customer = await customerForKey(db, key);
  if (customer === null) return unauthorized('unknown or revoked API key');
  return customerCaller(customer);
}

function nextMidnightUtc(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString();
}

// Counts one use of subject today if it is under limit; the count only rises while under it, in one statement,
// so concurrent requests cannot overshoot it.
export async function countUnderDailyLimit(db: D1Database, subject: string, now: Date, limit: number): Promise<boolean> {
  const calls = await db
    .prepare(
      `INSERT INTO usage (subject, day, calls) VALUES (?1, ?2, 1)
       ON CONFLICT (subject, day) DO UPDATE SET calls = calls + 1 WHERE calls < ?3 RETURNING calls`,
    )
    .bind(subject, now.toISOString().slice(0, 10), limit)
    .first<number>('calls');
  return calls !== null;
}

export async function meterCall(db: D1Database, caller: Caller, now: Date, upgradeUrl: string): Promise<CallToolResult | null> {
  if (await countUnderDailyLimit(db, caller.subject, now, caller.plan.callsPerDay)) return null;
  return errorResult(
    `Daily limit reached: the ${caller.plan.name} plan allows ${caller.plan.callsPerDay} tool calls a day. ` +
      `It resets at ${nextMidnightUtc(now)}. Upgrade for more: ${upgradeUrl}`,
  );
}
