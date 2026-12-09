import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import { describeItem, WATCH_KINDS, type WatchItem, type WatchKind } from '../billing/alerts.js';
import type { Access } from '../billing/metering.js';
import { isoSeconds, normalizeName, normalizePlace } from '../ingest/normalize.js';
import { licenseKey } from './licenses.js';
import { errorResult, failureResult, jsonResult } from './result.js';

export interface WatchAddArgs {
  kind: WatchKind;
  value?: string;
  county_fips?: string;
  city?: string;
}

export const watchAddInput = fromJsonSchema<WatchAddArgs>({
  type: 'object',
  properties: {
    kind: {
      type: 'string',
      enum: [...WATCH_KINDS],
      description:
        'What to watch: a DLI license number, a contractor name, a parcel by statewide PIN, or a saved search for new bids or new permits.',
    },
    value: {
      type: 'string',
      minLength: 1,
      maxLength: 200,
      description: 'The license number, contractor name or state PIN; for a search, the words to look for (optional).',
    },
    county_fips: { type: 'string', pattern: '^27\\d{3}$', description: 'Searches only: Minnesota county FIPS code, e.g. 27053.' },
    city: { type: 'string', minLength: 1, maxLength: 100, description: 'Searches only: city, e.g. "St. Cloud".' },
  },
  required: ['kind'],
  additionalProperties: false,
});

export interface WatchListArgs {
  cursor?: string;
}

export const watchListInput = fromJsonSchema<WatchListArgs>({
  type: 'object',
  properties: { cursor: { type: 'string', pattern: '^\\d+$', description: 'next_cursor from the previous page.' } },
  additionalProperties: false,
});

export interface WatchRemoveArgs {
  id: number;
}

export const watchRemoveInput = fromJsonSchema<WatchRemoveArgs>({
  type: 'object',
  properties: { id: { type: 'integer', minimum: 1, description: 'The watch item id from mndex_watch_list.' } },
  required: ['id'],
  additionalProperties: false,
});

export interface AlertWebhookArgs {
  url?: string;
}

export const alertWebhookInput = fromJsonSchema<AlertWebhookArgs>({
  type: 'object',
  properties: {
    url: { type: 'string', maxLength: 500, description: 'HTTPS URL to POST new alerts to after each ingest run; leave out to stop.' },
  },
  additionalProperties: false,
});

export interface AlertEmailArgs {
  email?: string;
}

export const alertEmailInput = fromJsonSchema<AlertEmailArgs>({
  type: 'object',
  properties: {
    email: { type: 'string', maxLength: 254, description: 'Address for a daily digest of new alerts; leave out to stop.' },
  },
  additionalProperties: false,
});

const LIST_PAGE = 100;
const WEBHOOK_SECRET_BYTES = 32;

export function needsKey(access: Access): string | null {
  return access.caller.customerId === null ? `Watchlists need an API key; see the plans at ${access.upgradeUrl}` : null;
}

export function needsPaidPlan(access: Access): string | null {
  return (
    needsKey(access) ??
    (access.caller.plan.watchItems === 0 ? `Watchlists and alerts need the Pro or Business plan: ${access.upgradeUrl}` : null)
  );
}

type NewItem = Omit<WatchItem, 'id'>;

function newItem(args: WatchAddArgs): NewItem | string {
  const search = args.kind === 'bid_search' || args.kind === 'permit_search';
  const value = args.value?.trim() ?? '';
  if (!search) {
    if (args.county_fips !== undefined || args.city !== undefined) return `county_fips and city apply only to bid_search and permit_search`;
    if (value === '') return `${args.kind} needs a value`;
    if (args.kind === 'license_number') return { kind: args.kind, value: licenseKey(value), county: null, city: null };
    if (args.kind !== 'contractor_name') return { kind: args.kind, value, county: null, city: null };
    const norm = normalizeName(value);
    return norm === null ? 'the contractor name has no letters or digits' : { kind: args.kind, value: norm, county: null, city: null };
  }
  if (value === '' && args.county_fips === undefined && args.city === undefined) return 'a search needs words, a county or a city';
  if (args.city !== undefined && normalizePlace(args.city) === null) return 'city has no letters or digits';
  return { kind: args.kind, value, county: args.county_fips ?? null, city: args.city?.trim() ?? null };
}

const SAME_ITEM = `customer_id = ?1 AND kind = ?2 AND value = ?3 AND coalesce(county, '') = coalesce(?4, '') AND coalesce(city, '') = coalesce(?5, '')`;

export async function watchAdd(db: D1Database, access: Access, args: WatchAddArgs): Promise<CallToolResult> {
  const refused = needsPaidPlan(access);
  if (refused !== null) return errorResult(refused);
  const item = newItem(args);
  if (typeof item === 'string') return errorResult(item);
  const { customerId, plan } = access.caller;
  const params = [customerId, item.kind, item.value, item.county, item.city];
  try {
    // The count and the insert are one statement, so concurrent adds cannot pass the plan's limit.
    const id = await db
      .prepare(
        `INSERT INTO watch_items (customer_id, kind, value, county, city, created_at)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE (SELECT count(*) FROM watch_items WHERE customer_id = ?1) < ?7
         ON CONFLICT DO NOTHING RETURNING id`,
      )
      .bind(...params, isoSeconds(new Date()), plan.watchItems)
      .first<number>('id');
    if (id !== null) return jsonResult({ added: describeItem({ id, ...item }) });
    const existing = await db
      .prepare(`SELECT id FROM watch_items WHERE ${SAME_ITEM}`)
      .bind(...params)
      .first<number>('id');
    if (existing !== null) return jsonResult({ already_watched: describeItem({ id: existing, ...item }) });
    return errorResult(`The ${plan.name} plan allows ${plan.watchItems} watch items; remove one or upgrade: ${access.upgradeUrl}`);
  } catch (error) {
    return failureResult('watch_add', error);
  }
}

interface ListRow extends WatchItem {
  created_at: string;
  checked_at: string | null;
}

export async function watchList(db: D1Database, access: Access, args: WatchListArgs): Promise<CallToolResult> {
  const refused = needsKey(access);
  if (refused !== null) return errorResult(refused);
  const customerId = access.caller.customerId;
  try {
    const { results } = await db
      .prepare(
        'SELECT id, kind, value, county, city, created_at, checked_at FROM watch_items WHERE customer_id = ? AND id > ? ORDER BY id LIMIT ?',
      )
      .bind(customerId, Number(args.cursor ?? 0), LIST_PAGE + 1)
      .all<ListRow>();
    const page = results.slice(0, LIST_PAGE);
    const webhookUrl = await db
      .prepare('SELECT webhook_url FROM customers WHERE id = ?')
      .bind(customerId)
      .first<string | null>('webhook_url');
    return jsonResult({
      plan: access.caller.plan.name,
      watch_item_limit: access.caller.plan.watchItems,
      webhook_url: webhookUrl,
      items: page.map((row) => ({ ...describeItem(row), created_at: row.created_at, checked_at: row.checked_at })),
      next_cursor: results.length > LIST_PAGE ? String(page[page.length - 1].id) : null,
    });
  } catch (error) {
    return failureResult('watch_list', error);
  }
}

export async function watchRemove(db: D1Database, access: Access, args: WatchRemoveArgs): Promise<CallToolResult> {
  const refused = needsKey(access);
  if (refused !== null) return errorResult(refused);
  try {
    const id = await db
      .prepare('DELETE FROM watch_items WHERE id = ? AND customer_id = ? RETURNING id')
      .bind(args.id, access.caller.customerId)
      .first<number>('id');
    return id === null ? errorResult(`no watch item ${args.id} on this account`) : jsonResult({ removed: id });
  } catch (error) {
    return failureResult('watch_remove', error);
  }
}

function webhookSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(WEBHOOK_SECRET_BYTES));
  return `whsec_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

const HTTPS_ONLY = 'url must be an https:// URL with no user name or password';
const PUBLIC_ONLY = 'url must name a public host by its domain name, not an IP address, localhost or an internal name';
// The Worker POSTs to this host, so refuse IP literals (private, loopback, metadata), single-label and internal names.
const INTERNAL_HOST = /^\[|^[\d.]+$|^[^.]*$|\.(localhost|local|internal)$/;

function webhookUrlError(text: string): string | null {
  if (!URL.canParse(text)) return HTTPS_ONLY;
  const url = new URL(text);
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return HTTPS_ONLY;
  return INTERNAL_HOST.test(url.hostname.replace(/\.$/, '')) ? PUBLIC_ONLY : null;
}

export async function alertWebhook(db: D1Database, access: Access, args: AlertWebhookArgs): Promise<CallToolResult> {
  const refused = args.url === undefined ? needsKey(access) : needsPaidPlan(access);
  if (refused !== null) return errorResult(refused);
  const invalid = args.url === undefined ? null : webhookUrlError(args.url);
  if (invalid !== null) return errorResult(invalid);
  const url = args.url === undefined ? null : new URL(args.url).href;
  const secret = url === null ? null : webhookSecret();
  try {
    await db
      .prepare('UPDATE customers SET webhook_url = ?, webhook_secret = ?, updated_at = ? WHERE id = ?')
      .bind(url, secret, isoSeconds(new Date()), access.caller.customerId)
      .run();
    if (url === null) return jsonResult({ webhook_url: null });
    return jsonResult({
      webhook_url: url,
      signing_secret: secret,
      notice:
        'The signing secret is shown only now. Each POST carries MNdex-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>" with the secret>.',
    });
  } catch (error) {
    return failureResult('alert_webhook', error);
  }
}

const EMAIL_ADDRESS = /^[^\s@<>"'(),;:[\]\\]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
const EMAIL_ON = 'New alerts go to this address as one digest at most once a day. Call mndex_alert_email with no email to stop.';
const EMAIL_OFF =
  'The address is saved, but email delivery is not switched on yet on this server, so no email is sent for now. mndex_alerts and mndex_alert_webhook work meanwhile.';

export async function alertEmail(db: D1Database, access: Access, args: AlertEmailArgs, emailOn: boolean): Promise<CallToolResult> {
  const refused = args.email === undefined ? needsKey(access) : needsPaidPlan(access);
  if (refused !== null) return errorResult(refused);
  const email = args.email?.trim() ?? null;
  if (email !== null && !EMAIL_ADDRESS.test(email)) return errorResult('email must be one plain address, like name@example.com');
  try {
    await db
      .prepare('UPDATE customers SET alert_email = ?, updated_at = ? WHERE id = ?')
      .bind(email, isoSeconds(new Date()), access.caller.customerId)
      .run();
    if (email === null) return jsonResult({ alert_email: null });
    return jsonResult({ alert_email: email, notice: emailOn ? EMAIL_ON : EMAIL_OFF });
  } catch (error) {
    return failureResult('alert_email', error);
  }
}
