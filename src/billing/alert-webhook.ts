import { errorMessage } from '../tools/result.js';
import { alertsWatermark, collectAlerts, type WatchItem } from './alerts.js';

// Bounds per ingest tick: the sources use 850 of the Worker's 1,000 D1 queries, and each customer here costs 3.
const CUSTOMERS_PER_TICK = 25;
export const ITEMS_PER_CUSTOMER = 100;
const TIMEOUT_MS = 10_000;

interface WebhookCustomer {
  id: number;
  webhook_url: string;
  webhook_secret: string;
}

const PENDING = 'customer_id = ?1 AND coalesce(pushed_at, created_at) < ?2';

export async function signWebhook(secret: string, body: string, unixSeconds: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${unixSeconds}.${body}`));
  const hex = Array.from(new Uint8Array(mac), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `t=${unixSeconds},v1=${hex}`;
}

async function post(customer: WebhookCustomer, body: string, fetcher: typeof fetch): Promise<void> {
  const signature = await signWebhook(customer.webhook_secret, body, Math.floor(Date.now() / 1000));
  const response = await fetcher(customer.webhook_url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'MNdex-Signature': signature },
    body,
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
}

async function pushCustomer(db: D1Database, customer: WebhookCustomer, to: string, fetcher: typeof fetch): Promise<void> {
  const { results: items } = await db
    .prepare(
      `SELECT id, kind, value, county, city, coalesce(pushed_at, created_at) AS since FROM watch_items WHERE ${PENDING} ORDER BY since, id LIMIT ?3`,
    )
    .bind(customer.id, to, ITEMS_PER_CUSTOMER)
    .all<WatchItem & { since: string }>();
  const alerts = (await collectAlerts(db, items, to)).filter((item) => item.changes.length > 0);
  if (alerts.length > 0) await post(customer, JSON.stringify({ as_of: to, alerts }), fetcher);
  await db
    .prepare('UPDATE watch_items SET pushed_at = ?2 WHERE customer_id = ?1 AND id IN (SELECT value FROM json_each(?3))')
    .bind(customer.id, to, JSON.stringify(items.map((item) => item.id)))
    .run();
}

// After an ingest tick: POST each paid customer's new alerts to their webhook. A failed POST is retried next tick, and
// so is a customer whose POST could end past stopAt (the tick's wall limit).
export async function pushAlerts(db: D1Database, fetcher: typeof fetch = fetch, stopAt = Number.POSITIVE_INFINITY): Promise<void> {
  const to = await alertsWatermark(db);
  if (to === null) return;
  // Random order, so customers whose webhooks keep failing cannot hold every slot.
  const { results: customers } = await db
    .prepare(
      `SELECT id, webhook_url, webhook_secret FROM customers c WHERE webhook_url IS NOT NULL AND plan != 'free'
       AND EXISTS (SELECT 1 FROM watch_items w WHERE w.customer_id = c.id AND coalesce(w.pushed_at, w.created_at) < ?1)
       ORDER BY random() LIMIT ?2`,
    )
    .bind(to, CUSTOMERS_PER_TICK)
    .all<WebhookCustomer>();
  for (const [index, customer] of customers.entries()) {
    if (Date.now() + TIMEOUT_MS > stopAt) {
      const left = customers.length - index;
      console.log(`[mndex] alert webhooks left to the next tick: ${left} customer${left === 1 ? '' : 's'}`);
      return;
    }
    try {
      await pushCustomer(db, customer, to, fetcher);
    } catch (error) {
      console.error(`[mndex] alert webhook for customer ${customer.id} failed: ${errorMessage(error)}`);
    }
  }
}
