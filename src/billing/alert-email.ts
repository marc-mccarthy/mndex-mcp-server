import type { Env } from '../env.js';
import { isoSeconds } from '../ingest/normalize.js';
import { escapeHtml } from '../pages/html.js';
import { errorMessage } from '../tools/result.js';
import { ITEMS_PER_CUSTOMER } from './alert-webhook.js';
import { type Alert, alertsWatermark, collectAlerts, type WatchItem } from './alerts.js';

// 4 a tick keeps both bounds: about 14 D1 queries after the webhook push (each customer costs 3), and at most
// 96 emails a day, inside the 3,000 a month Cloudflare Email Service includes.
const CUSTOMERS_PER_TICK = 4;
const DAY_MS = 24 * 60 * 60 * 1000;
// The EMAIL binding's send takes no abort signal; each send is given up after this long.
const SEND_ALLOWANCE_MS = 10_000;

interface EmailCustomer {
  id: number;
  alert_email: string;
}

type ItemAlerts = Awaited<ReturnType<typeof collectAlerts>>[number];

export interface Digest {
  subject: string;
  text: string;
  html: string;
}

const PENDING = 'customer_id = ?1 AND coalesce(emailed_at, created_at) < ?2';
const LABEL_FIELDS = ['title', 'name', 'license_number', 'permit_number', 'address', 'state_pin'];
const STOP = 'To stop these emails, call mndex_alert_email with no email.';
const ADDRESS = /[^\s<>"'(),;:]+@[^\s<>"'(),;:]+/g;

export function emailEnabled(env: Pick<Env, 'EMAIL' | 'EMAIL_FROM'>): boolean {
  return env.EMAIL !== undefined && (env.EMAIL_FROM?.trim() ?? '') !== '';
}

function watchLine(item: ItemAlerts): string {
  const { kind, value, county_fips, city } = item.watch;
  const place = [county_fips && `county ${county_fips}`, city].filter(Boolean).join(', ');
  return `${kind.replaceAll('_', ' ')}: ${value === '' ? '(any)' : value}${place === '' ? '' : ` (${place})`}`;
}

function changeLine(change: Alert): string {
  const label = LABEL_FIELDS.map((field) => change[field]).filter((value) => typeof value === 'string' && value !== '');
  const values = change.old_value || change.new_value ? ` (${change.old_value ?? 'none'} to ${change.new_value ?? 'none'})` : '';
  return `${change.record} ${change.change.replaceAll('_', ' ')}${values}: ${label.join(', ')}`;
}

const sourceLine = (change: Alert) => `${change.source.name}, as of ${change.source.as_of}`;
const MORE = 'More changes than fit here; call mndex_alerts or the read tools for the rest.';

function textDigest(alerts: ItemAlerts[], asOf: string): string {
  const blocks = alerts.map((item) =>
    [
      watchLine(item),
      ...item.changes.map((change) => `- ${changeLine(change)}\n  ${sourceLine(change)}: ${change.source.link}`),
      ...(item.more ? [MORE] : []),
    ].join('\n'),
  );
  return `New MNdex alerts up to ${asOf}.\n\n${blocks.join('\n\n')}\n\n${STOP}\n`;
}

function htmlDigest(alerts: ItemAlerts[], asOf: string): string {
  const blocks = alerts.map((item) => {
    const changes = item.changes.map(
      (change) =>
        `<li>${escapeHtml(changeLine(change))}<br><a href="${escapeHtml(change.source.link)}">${escapeHtml(sourceLine(change))}</a></li>`,
    );
    const more = item.more ? `<p>${escapeHtml(MORE)}</p>` : '';
    return `<h2>${escapeHtml(watchLine(item))}</h2>\n<ul>${changes.join('')}</ul>${more}`;
  });
  return `<!doctype html><html><body>\n<p>New MNdex alerts up to ${escapeHtml(asOf)}.</p>\n${blocks.join('\n')}\n<p>${escapeHtml(STOP)}</p>\n</body></html>`;
}

export function alertDigest(alerts: ItemAlerts[], asOf: string): Digest {
  const count = alerts.reduce((sum, item) => sum + item.changes.length, 0);
  const subject = `MNdex: ${count} new alert${count === 1 ? '' : 's'}`;
  return { subject, text: textDigest(alerts, asOf), html: htmlDigest(alerts, asOf) };
}

async function settlesWithin(work: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  try {
    return await Promise.race([work.then(() => true), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function emailCustomer(db: D1Database, email: SendEmail, from: string, customer: EmailCustomer, to: string): Promise<void> {
  const { results: items } = await db
    .prepare(
      `SELECT id, kind, value, county, city, coalesce(emailed_at, created_at) AS since FROM watch_items WHERE ${PENDING} ORDER BY since, id LIMIT ?3`,
    )
    .bind(customer.id, to, ITEMS_PER_CUSTOMER)
    .all<WatchItem & { since: string }>();
  const alerts = (await collectAlerts(db, items, to)).filter((item) => item.changes.length > 0);
  const markItems = db
    .prepare('UPDATE watch_items SET emailed_at = ?2 WHERE customer_id = ?1 AND id IN (SELECT value FROM json_each(?3))')
    .bind(customer.id, to, JSON.stringify(items.map((item) => item.id)));
  if (alerts.length === 0) {
    await markItems.run();
    return;
  }
  if (!(await settlesWithin(email.send({ to: customer.alert_email, from, ...alertDigest(alerts, to) }), SEND_ALLOWANCE_MS))) {
    // It may still arrive, so wait the day; its items keep their cursor, so a lost email loses no change.
    await db.prepare('UPDATE customers SET alert_emailed_at = ? WHERE id = ?').bind(isoSeconds(new Date()), customer.id).run();
    console.error(`[mndex] alert email for customer ${customer.id} did not finish in 10 s; its changes go in the next digest`);
    return;
  }
  await db.batch([
    markItems,
    db.prepare('UPDATE customers SET alert_emailed_at = ? WHERE id = ?').bind(isoSeconds(new Date()), customer.id),
  ]);
}

// After an ingest tick: email each paid customer who set an address one digest of new alerts, at most once a day.
// A failed send is retried next tick, and so is a customer whose send could end past stopAt (the tick's wall limit).
export async function emailAlerts(env: Env, stopAt = Number.POSITIVE_INFINITY): Promise<void> {
  if (!emailEnabled(env)) return;
  const email = env.EMAIL as SendEmail;
  const from = (env.EMAIL_FROM as string).trim();
  const to = await alertsWatermark(env.DB);
  if (to === null) return;
  const { results: customers } = await env.DB.prepare(
    `SELECT id, alert_email FROM customers c WHERE alert_email IS NOT NULL AND plan != 'free'
       AND (alert_emailed_at IS NULL OR alert_emailed_at <= ?2)
       AND EXISTS (SELECT 1 FROM watch_items w WHERE w.customer_id = c.id AND coalesce(w.emailed_at, w.created_at) < ?1)
       ORDER BY random() LIMIT ?3`,
  )
    .bind(to, isoSeconds(new Date(Date.now() - DAY_MS)), CUSTOMERS_PER_TICK)
    .all<EmailCustomer>();
  for (const [index, customer] of customers.entries()) {
    if (Date.now() + SEND_ALLOWANCE_MS > stopAt) {
      const left = customers.length - index;
      console.log(`[mndex] alert emails left to the next tick: ${left} customer${left === 1 ? '' : 's'}`);
      return;
    }
    try {
      await emailCustomer(env.DB, email, from, customer, to);
    } catch (error) {
      // Send errors can quote the recipient, and logs must not hold addresses.
      console.error(`[mndex] alert email for customer ${customer.id} failed: ${errorMessage(error).replace(ADDRESS, '<address>')}`);
    }
  }
}
