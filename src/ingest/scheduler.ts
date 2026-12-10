import { emailAlerts } from '../billing/alert-email.js';
import { pushAlerts } from '../billing/alert-webhook.js';
import { recordFinishedTick } from '../billing/alerts.js';
import type { Env } from '../env.js';
import { errorMessage } from '../tools/result.js';
import { anokaCountyBids } from './anoka-county-bids.js';
import { appleValleyBids } from './apple-valley-bids.js';
import { blaineBids } from './blaine-bids.js';
import { blainePermits } from './blaine-permits.js';
import { bloomingtonBids } from './bloomington-bids.js';
import { bloomingtonPermits } from './bloomington-permits.js';
import { brooklynParkBids } from './brooklyn-park-bids.js';
import { brooklynParkPermits } from './brooklyn-park-permits.js';
import { burnsvilleBids } from './burnsville-bids.js';
import { burnsvillePermits } from './burnsville-permits.js';
import { civicplusAgendas } from './civicplus-agendas.js';
import { connex } from './connex.js';
import { coonRapidsBids } from './coon-rapids-bids.js';
import { cottageGroveLicenses } from './cottage-grove-licenses.js';
import { cottageGrovePermits } from './cottage-grove-permits.js';
import { retryingDb } from './d1-retry.js';
import { dakotaCountyBids } from './dakota-county-bids.js';
import { dliLicenses } from './dli-licenses.js';
import { eaganBids } from './eagan-bids.js';
import { createSourceFetch, type SourceFetch } from './fetch.js';
import { hennepinSeptic } from './hennepin-septic.js';
import { hennepinSupplierPortal } from './hennepin-supplier-portal.js';
import { lakevilleBids } from './lakeville-bids.js';
import { legSchedule } from './leg-schedule.js';
import { logisEpermits } from './logis-epermits.js';
import { mapleGroveBids } from './maple-grove-bids.js';
import { maplewoodLicenses } from './maplewood-licenses.js';
import { maplewoodPermits } from './maplewood-permits.js';
import { metrogisParcels } from './metrogis-parcels.js';
import { minneapolisFoodInspections } from './minneapolis-food-inspections.js';
import { minneapolisLicenses } from './minneapolis-licenses.js';
import { minneapolisPermits } from './minneapolis-permits.js';
import { minnetonkaBids } from './minnetonka-bids.js';
import { mmbTransparency } from './mmb-transparency.js';
import { mndotLettings } from './mndot-lettings.js';
import { mngeoHealthFacilities } from './mngeo-health-facilities.js';
import { moorheadBids } from './moorhead-bids.js';
import { moorheadPermits } from './moorhead-permits.js';
import { mpcaWimn } from './mpca-wimn.js';
import { isoSeconds } from './normalize.js';
import { openParcels } from './open-parcels.js';
import { ramseyCountyOpportunities } from './ramsey-county-opportunities.js';
import { renormalizePending, renormalizeStored } from './renormalize.js';
import { rochesterBids } from './rochester-bids.js';
import { rochesterLicenses } from './rochester-licenses.js';
import { rochesterPermits } from './rochester-permits.js';
import { rosevilleLicenses } from './roseville-licenses.js';
import { rosevillePermits } from './roseville-permits.js';
import { saintPaulLicenses } from './saint-paul-licenses.js';
import { saintPaulPermits } from './saint-paul-permits.js';
import { saintPaulPermitsOpenData } from './saint-paul-permits-open-data.js';
import { shakopeeBids } from './shakopee-bids.js';
import { shakopeeLicenses } from './shakopee-licenses.js';
import { shakopeePermits } from './shakopee-permits.js';
import { addEarlierSkips, newSkips, type Skips, skipWarning, tooManyMessage, tooManySkipped } from './skips.js';
import { type Budget, hasBudget, type IngestResult, type IngestSource, runUnfinished } from './source.js';
import { sppsBids } from './spps-bids.js';
import { stCloudBids } from './st-cloud-bids.js';
import { stCloudPermits } from './st-cloud-permits.js';
import { stLouisParkBids } from './st-louis-park-bids.js';
import { stateRegister } from './state-register.js';
import { washingtonCountyBids } from './washington-county-bids.js';

// Inside the Cron caller's 15-minute wall limit (src/ingest/runner.ts) and D1's 1,000 queries per invocation, leaving
// room for the alert steps' uncounted queries (about 92), a loader's last query past its budget check and the late
// retries below (SOURCE_RETRY, STATE_RETRY): 850 + 92 + 1 + 3 + 24 = 970.
const TICK_MS = 10 * 60 * 1000;
const TICK_QUERIES = 850;
// Held back from the sources while the normalization backfill is unfinished, so a first full load cannot starve it.
const BACKFILL_RESERVE = { ms: 2 * 60 * 1000, queries: 200 };
const NO_RESERVE = { ms: 0, queries: 0 };
// A source or the alert steps can run past their share, so an unfinished backfill still gets one page (the state read,
// a SELECT and up to 5 batches), unless the tick is already so late that the page could pass the wall limit.
const BACKFILL_PAGE = { ms: 30 * 1000, queries: 7 };
const LAST_BACKFILL_PAGE_MS = 13 * 60 * 1000;
// D1 can refuse writes for minutes under a heavy first load. A source's write near its deadline may still start its
// retries (10, 20, 40 s) up to 12 minutes in, 3 queries past the budget; the claims, saved states and the tick's
// finish up to 14 minutes, with 24 queries of their own. Alerts start only before 13 minutes (webhooks take 10 s each).
const SOURCE_RETRY = { ms: 12 * 60 * 1000, extraQueries: 3 };
const STATE_RETRY = { ms: 14 * 60 * 1000, queries: 24 };
const LAST_ALERTS_MS = 13 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
// Daily call counts only meter today; older ones hold hashed IPs, so they go after 2 days.
const USAGE_KEEP_MS = 2 * 24 * HOUR_MS;
// A failing source waits this long, or its own interval if shorter, so a blocked site is not asked every hour.
const ERROR_RETRY_HOURS = 6;

interface StateRow {
  source_id: string;
  cursor: string | null;
  next_due_at: string | null;
  last_success_at: string | null;
  rows_skipped: number;
  last_warning: string | null;
  in_pass: number;
}

const TRACE_URL = 'https://www.cloudflare.com/cdn-cgi/trace';

export const SOURCES: IngestSource[] = [
  dliLicenses,
  metrogisParcels,
  openParcels,
  connex,
  minneapolisPermits,
  saintPaulPermitsOpenData,
  saintPaulPermits,
  rochesterPermits,
  washingtonCountyBids,
  mapleGroveBids,
  anokaCountyBids,
  bloomingtonBids,
  hennepinSupplierPortal,
  mndotLettings,
  logisEpermits,
  blainePermits,
  brooklynParkPermits,
  stCloudPermits,
  stateRegister,
  minneapolisFoodInspections,
  hennepinSeptic,
  bloomingtonPermits,
  burnsvillePermits,
  moorheadPermits,
  ramseyCountyOpportunities,
  dakotaCountyBids,
  rochesterBids,
  brooklynParkBids,
  lakevilleBids,
  blaineBids,
  stCloudBids,
  appleValleyBids,
  coonRapidsBids,
  eaganBids,
  burnsvilleBids,
  minnetonkaBids,
  stLouisParkBids,
  moorheadBids,
  sppsBids,
  shakopeeBids,
  shakopeePermits,
  cottageGrovePermits,
  maplewoodPermits,
  rosevillePermits,
  mmbTransparency,
  minneapolisLicenses,
  saintPaulLicenses,
  mpcaWimn,
  shakopeeLicenses,
  cottageGroveLicenses,
  maplewoodLicenses,
  rosevilleLicenses,
  rochesterLicenses,
  mngeoHealthFacilities,
  legSchedule,
  civicplusAgendas,
];

// Sources not mid-load go before unfinished loads, so a long first load cannot hold back their refreshes and retries.
function dueSources(sources: IngestSource[], states: Map<string, StateRow>, now: string): IngestSource[] {
  const dueAt = (source: IngestSource) => states.get(source.id)?.next_due_at ?? '';
  const inPass = (source: IngestSource) => states.get(source.id)?.in_pass ?? 0;
  return sources.filter((source) => dueAt(source) <= now).sort((a, b) => inPass(a) - inPass(b) || dueAt(a).localeCompare(dueAt(b)));
}

// A pass is open from a tick that returns not done until the tick that finishes it; its skips add up over its ticks,
// and a finished pass keeps its totals until the next pass starts. A cursor alone cannot tell, as many stay set
// between passes.
function passSkips(previous: StateRow | undefined, skips: Skips): Skips {
  return previous?.in_pass ? addEarlierSkips(skips, previous.rows_skipped, previous.last_warning) : skips;
}

function saveResult(db: D1Database, source: IngestSource, result: IngestResult, now: Date, previous: StateRow | undefined, skips: Skips) {
  const nowIso = isoSeconds(now);
  // An unfinished load stays due, behind the loads that waited longer.
  const nextDue = result.done ? isoSeconds(new Date(now.getTime() + source.intervalHours * HOUR_MS)) : nowIso;
  const lastSuccess = result.done ? nowIso : (previous?.last_success_at ?? null);
  const pass = passSkips(previous, skips);
  return db
    .prepare(
      `INSERT INTO ingest_state (source_id, cursor, next_due_at, last_success_at, last_error, rows_changed, rows_skipped, last_warning,
         in_pass)
       VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)
       ON CONFLICT (source_id) DO UPDATE SET cursor = excluded.cursor, next_due_at = excluded.next_due_at,
         last_success_at = excluded.last_success_at, last_error = NULL, rows_changed = excluded.rows_changed,
         rows_skipped = excluded.rows_skipped, last_warning = excluded.last_warning, in_pass = excluded.in_pass`,
    )
    .bind(source.id, result.cursor, nextDue, lastSuccess, result.rowsChanged, pass.skipped, skipWarning(pass), result.done ? 0 : 1)
    .run();
}

// What a run that failed only for too many skips still saves, for a source marked retriesSkippedReports.
interface KeptRun {
  cursor: string | null;
  inPass: number;
  pass: Skips;
}

function retryAt(source: IngestSource, now: Date): string {
  return isoSeconds(new Date(now.getTime() + Math.min(source.intervalHours, ERROR_RETRY_HOURS) * HOUR_MS));
}

// Set before each run, so a source that crashes the tick, or whose result cannot be saved, waits like a failed one and
// shows its run has not finished; the saved result or error replaces both.
function claim(db: D1Database, source: IngestSource, now: Date) {
  return db
    .prepare(
      `INSERT INTO ingest_state (source_id, next_due_at, last_error) VALUES (?1, ?2, ?3)
       ON CONFLICT (source_id) DO UPDATE SET next_due_at = excluded.next_due_at, last_error = excluded.last_error`,
    )
    .bind(source.id, retryAt(source, now), runUnfinished(isoSeconds(now)))
    .run();
}

function saveError(db: D1Database, source: IngestSource, message: string, now: Date, kept?: KeptRun) {
  const keep = (column: string) => `${column} = CASE WHEN ?8 THEN excluded.${column} ELSE ingest_state.${column} END`;
  return db
    .prepare(
      `INSERT INTO ingest_state (source_id, next_due_at, last_error, cursor, in_pass, rows_skipped, last_warning)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
       ON CONFLICT (source_id) DO UPDATE SET next_due_at = excluded.next_due_at, last_error = excluded.last_error,
         ${['cursor', 'in_pass', 'rows_skipped', 'last_warning'].map(keep).join(', ')}`,
    )
    .bind(
      source.id,
      retryAt(source, now),
      message,
      kept?.cursor ?? null,
      kept?.inPass ?? 0,
      kept?.pass.skipped ?? 0,
      kept === undefined ? null : skipWarning(kept.pass),
      kept === undefined ? 0 : 1,
    )
    .run();
}

interface Tick {
  db: D1Database;
  stateDb: D1Database;
  now: Date;
  budget: Budget;
  fetch: SourceFetch;
}

// Claims, runs and saves one source; throws only when its claim or its outcome cannot be written.
async function runSource(tick: Tick, source: IngestSource, previous: StateRow | undefined) {
  const { db, stateDb, now, budget } = tick;
  await claim(stateDb, source, now);
  budget.queriesLeft -= 1;
  const skips = newSkips();
  let kept: KeptRun | undefined;
  try {
    const result = await source.run({
      db,
      fetch: tick.fetch,
      now: isoSeconds(now),
      cursor: previous?.cursor ?? null,
      firstLoad: previous?.last_success_at == null,
      budget,
      skips,
    });
    if (tooManySkipped(skips)) {
      // Its writes are stored; the saved cursor makes the unreadable report a repeat on the next run, not new forever.
      if (source.retriesSkippedReports) {
        kept = { cursor: result.cursor, inPass: result.done ? 0 : 1, pass: passSkips(previous, skips) };
      }
      throw new Error(tooManyMessage(skips.skipped, skips.checked, skips.first));
    }
    await saveResult(stateDb, source, result, now, previous, skips);
  } catch (error) {
    const message = errorMessage(error);
    console.error(`[mndex] ingest ${source.id} failed: ${message}`);
    await saveError(stateDb, source, message, now, kept);
  }
  budget.queriesLeft -= 1;
}

// A last step that fails is logged, so the steps after it still run.
async function lastStep(what: string, step: () => Promise<unknown>) {
  try {
    await step();
  } catch (error) {
    console.error(`[mndex] ingest could not ${what}: ${errorMessage(error)}`);
  }
}

// Each tick logs the data center it ran in, to show it stayed in the US. The trace's loc field is left out: it names
// the egress IP's country, which reads "US" even in SIN or CDG.
export async function logTickLocation(fetch: SourceFetch) {
  try {
    const trace = await (await fetch(TRACE_URL)).text();
    const field = (name: string) => new RegExp(`^${name}=(.*)$`, 'm').exec(trace)?.[1] ?? 'unknown';
    console.log(`[mndex] ingest tick running in ${field('colo')}`);
  } catch (error) {
    console.log(`[mndex] ingest tick location unknown: ${errorMessage(error)}`);
  }
}

// One hourly tick: drop expired live_cache rows and old usage counts, run each due source, oldest first, until the
// budget is spent or a source's state cannot be saved, then mark the tick finished, push alerts to customer webhooks,
// email alert digests and re-normalize stored rows with what is left of the budget, plus BACKFILL_RESERVE, which the
// sources leave while that backfill is unfinished. Every D1 call retries an overload (retryingDb).
export async function runIngest(env: Env, now: Date, sources: IngestSource[] = SOURCES, fetch: SourceFetch = createSourceFetch(env)) {
  const start = Date.now();
  const budget: Budget = { deadline: start + TICK_MS, queriesLeft: TICK_QUERIES };
  await logTickLocation(fetch);
  const db = retryingDb(env.DB, budget, { until: start + SOURCE_RETRY.ms, extraQueries: SOURCE_RETRY.extraQueries });
  const stateDb = retryingDb(env.DB, { deadline: start + STATE_RETRY.ms, queriesLeft: STATE_RETRY.queries });
  const nowIso = isoSeconds(now);
  await db.prepare('DELETE FROM live_cache WHERE expires_at < ?').bind(nowIso).run();
  await db
    .prepare('DELETE FROM usage WHERE day < ?')
    .bind(new Date(now.getTime() - USAGE_KEEP_MS).toISOString().slice(0, 10))
    .run();
  const { results } = await db
    .prepare('SELECT source_id, cursor, next_due_at, last_success_at, rows_skipped, last_warning, in_pass FROM ingest_state')
    .all<StateRow>();
  const reserve = (await renormalizePending(db)) ? BACKFILL_RESERVE : NO_RESERVE;
  budget.queriesLeft -= 4 + reserve.queries;
  budget.deadline -= reserve.ms;
  const states = new Map(results.map((row) => [row.source_id, row]));
  const tick: Tick = { db, stateDb, now, budget, fetch };
  for (const source of dueSources(sources, states, nowIso)) {
    if (!hasBudget(budget)) break;
    try {
      await runSource(tick, source, states.get(source.id));
    } catch (error) {
      // D1 is likely overloaded; the claim already backs this source off, and the next tick tries the rest.
      console.error(`[mndex] ingest stopped: the state of ${source.id} could not be saved: ${errorMessage(error)}`);
      break;
    }
  }
  // Rows of sources cut short are stamped with this tick's start and already stored, so the alerts watermark holds.
  await lastStep('mark the tick finished', () => recordFinishedTick(stateDb, nowIso));
  if (Date.now() < start + LAST_ALERTS_MS) {
    await lastStep('push alerts', () => pushAlerts(db));
    await lastStep('email alerts', () => emailAlerts({ ...env, DB: db }));
  } else console.log('[mndex] ingest left alerts to the next tick: the tick is past 13 minutes');
  budget.queriesLeft += reserve.queries;
  budget.deadline += reserve.ms;
  if (reserve === BACKFILL_RESERVE && Date.now() < start + LAST_BACKFILL_PAGE_MS) {
    budget.deadline = Math.max(budget.deadline, Date.now() + BACKFILL_PAGE.ms);
    budget.queriesLeft = Math.max(budget.queriesLeft, BACKFILL_PAGE.queries);
  }
  await lastStep('re-normalize stored rows', () => renormalizeStored(db, budget, nowIso));
}
