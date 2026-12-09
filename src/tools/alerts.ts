import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import { alertsWatermark, CHANGES_PER_ITEM, collectAlerts, type WatchItem } from '../billing/alerts.js';
import type { Access } from '../billing/metering.js';
import { errorResult, failureResult, jsonResult } from './result.js';
import { needsPaidPlan } from './watch.js';

export interface AlertsArgs {
  limit?: number;
}

export const alertsInput = fromJsonSchema<AlertsArgs>({
  type: 'object',
  properties: {
    limit: { type: 'integer', minimum: 1, maximum: 50, default: 25, description: 'Watch items to check in this call.' },
  },
  additionalProperties: false,
});

const NOTICE =
  'Each watch item reports what changed since it was last checked, up to the last finished ingest run (as_of), newest first. ' +
  'Contractor name matches are possible matches. When items_pending is above 0, call again for the rest. ' +
  'items_waiting counts items already checked up to as_of, or added after it; they have news only after the next ingest run. ' +
  `An item with more: true had over ${CHANGES_PER_ITEM} changes and lists only the newest ${CHANGES_PER_ITEM}; ` +
  'get the rest from (since, as_of] with mndex_license_changes, mndex_new_permits, mndex_new_bids or mndex_contract_awards_for.';

type DueItem = WatchItem & { since: string };

const DUE = `FROM watch_items WHERE customer_id = ?1 AND coalesce(checked_at, created_at) < ?2`;
const WAITING = `FROM watch_items WHERE customer_id = ?1 AND coalesce(checked_at, created_at) >= ?2`;

export async function alerts(db: D1Database, access: Access, args: AlertsArgs): Promise<CallToolResult> {
  const refused = needsPaidPlan(access);
  if (refused !== null) return errorResult(refused);
  const customerId = access.caller.customerId;
  try {
    const to = await alertsWatermark(db);
    if (to === null)
      return jsonResult({ notice: 'No ingest run has finished yet, so there are no alerts.', as_of: null, alerts: [], items_pending: 0 });
    const { results: items } = await db
      .prepare(`SELECT id, kind, value, county, city, coalesce(checked_at, created_at) AS since ${DUE} ORDER BY since, id LIMIT ?3`)
      .bind(customerId, to, args.limit ?? 25)
      .all<DueItem>();
    const found = await collectAlerts(db, items, to);
    // Counted before this call marks its items checked, so they count as checked, not as waiting.
    const [waiting, , pending] = await db.batch<{ count: number }>([
      db.prepare(`SELECT count(*) AS count ${WAITING}`).bind(customerId, to),
      db
        .prepare('UPDATE watch_items SET checked_at = ?2 WHERE customer_id = ?1 AND id IN (SELECT value FROM json_each(?3))')
        .bind(customerId, to, JSON.stringify(items.map((item) => item.id))),
      db.prepare(`SELECT count(*) AS count ${DUE}`).bind(customerId, to),
    ]);
    return jsonResult({
      notice: NOTICE,
      as_of: to,
      alerts: found.filter((item) => item.changes.length > 0),
      items_checked: items.length,
      items_pending: pending.results[0].count,
      items_waiting: waiting.results[0].count,
    });
  } catch (error) {
    return failureResult('alerts', error);
  }
}
