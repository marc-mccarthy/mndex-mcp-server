import { normalizeName, renormalizeAddress } from './normalize.js';
import { type Budget, hasBudget } from './source.js';

// A table whose stored *_norm columns follow from its other columns: each name column's norm is normalizeName of it,
// and address_norm is renormalizeAddress of itself and the raw address.
interface Step {
  table: string;
  names: [string, string][];
  address?: true;
  where?: string;
}

const STEPS: Step[] = [
  { table: 'people_index', names: [['name', 'name_norm']] },
  { table: 'permit_contacts', names: [['name', 'name_norm']] },
  { table: 'license_contacts', names: [['name', 'name_norm']] },
  { table: 'award_bidders', names: [['bidder_name', 'bidder_name_norm']] },
  { table: 'contract_awards', names: [['awardee_name', 'awardee_name_norm']] },
  {
    table: 'licenses',
    names: [
      ['name', 'name_norm'],
      ['dba_name', 'dba_name_norm'],
    ],
  },
  {
    table: 'business_licenses',
    names: [
      ['name', 'name_norm'],
      ['dba_name', 'dba_name_norm'],
    ],
    address: true,
  },
  { table: 'permits', names: [['contractor_name', 'contractor_name_norm']], address: true },
  { table: 'inspections', names: [['facility_name', 'facility_name_norm']], address: true },
  { table: 'environmental_sites', names: [['name', 'name_norm']], address: true },
  { table: 'parcels', names: [], address: true },
  { table: 'payments', names: [['payee_name', 'payee_name_norm']] },
  // A contractor_name watch keeps only its normalized value, which normalizes to the same as the name it came from.
  { table: 'watch_items', names: [['value', 'value']], where: "kind = 'contractor_name'" },
];

export const PAGE_ROWS = 2000;
// Each batch is one D1 query; the loaders keep theirs at 1,000 statements or fewer too.
const BATCH_STATEMENTS = 500;

interface State {
  step: number;
  after_id: number;
}

type Row = Record<string, string | number | null>;

function selectSql(step: Step): string {
  const columns = new Set(['id', ...step.names.flat(), ...(step.address ? ['address', 'address_norm'] : [])]);
  const where = step.where === undefined ? '' : ` AND ${step.where}`;
  return `SELECT ${[...columns].join(', ')} FROM ${step.table} WHERE id > ?1${where} ORDER BY id LIMIT ?2`;
}

// The norm columns of a row that differ under the current rules, with their new values.
function changes(step: Step, row: Row): Map<string, string> {
  const changed = new Map<string, string>();
  for (const [raw, norm] of step.names) {
    const value = typeof row[raw] === 'string' ? normalizeName(row[raw] as string) : null;
    if (value !== null && value !== row[norm]) changed.set(norm, value);
  }
  if (step.address && typeof row.address_norm === 'string') {
    const value = renormalizeAddress(row.address_norm, row.address as string | null);
    if (value !== row.address_norm) changed.set('address_norm', value);
  }
  return changed;
}

// Only the norm columns are set, and only while they still hold what was read, so content_hash and changed_at stay.
function updateStatement(db: D1Database, step: Step, row: Row, changed: Map<string, string>): D1PreparedStatement {
  const columns = [...changed.keys()];
  const set = columns.map((column, index) => `${column} = ?${index + 2}`).join(', ');
  const same = columns.map((column, index) => `${column} IS ?${columns.length + index + 2}`).join(' AND ');
  return db
    .prepare(`UPDATE OR IGNORE ${step.table} SET ${set} WHERE id = ?1 AND ${same}`)
    .bind(row.id, ...changed.values(), ...columns.map((column) => row[column]));
}

function saveStatement(db: D1Database, state: State, finishedAt: string | null): D1PreparedStatement {
  return db
    .prepare('UPDATE normalize_state SET step = ?1, after_id = ?2, finished_at = ?3 WHERE id = 1')
    .bind(state.step, state.after_id, finishedAt);
}

// One page of the current step: its rows brought to the current rules, then the state moved past them.
async function runPage(db: D1Database, budget: Budget, state: State, now: string, pageRows: number): Promise<boolean> {
  const step = STEPS[state.step];
  const { results } = await db.prepare(selectSql(step)).bind(state.after_id, pageRows).all<Row>();
  budget.queriesLeft -= 1;
  const statements = results.flatMap((row) => {
    const changed = changes(step, row);
    return changed.size === 0 ? [] : [updateStatement(db, step, row, changed)];
  });
  const next =
    results.length < pageRows
      ? { step: state.step + 1, after_id: 0 }
      : { step: state.step, after_id: Number(results[results.length - 1].id) };
  const finished = next.step === STEPS.length;
  Object.assign(state, next);
  if (statements.length === 0 && !finished) return false;
  const writes = [...statements, saveStatement(db, state, finished ? now : null)];
  for (let start = 0; start < writes.length; start += BATCH_STATEMENTS) {
    await db.batch(writes.slice(start, start + BATCH_STATEMENTS));
    budget.queriesLeft -= 1;
  }
  return true;
}

export async function renormalizePending(db: D1Database): Promise<boolean> {
  return (await db.prepare('SELECT 1 FROM normalize_state WHERE id = 1 AND finished_at IS NULL').first()) !== null;
}

// After the normalization rules change (migration 0020), re-normalizes stored *_norm columns in pages, within what is
// left of the tick's budget, resuming where the last tick stopped; content_hash, changed_at and events never change.
export async function renormalizeStored(db: D1Database, budget: Budget, now: string, pageRows = PAGE_ROWS): Promise<void> {
  if (!hasBudget(budget)) return;
  const state = await db.prepare('SELECT step, after_id FROM normalize_state WHERE id = 1 AND finished_at IS NULL').first<State>();
  budget.queriesLeft -= 1;
  if (state === null) return;
  let saved = true;
  while (state.step < STEPS.length && hasBudget(budget)) {
    saved = await runPage(db, budget, state, now, pageRows);
  }
  if (saved) return;
  await saveStatement(db, state, null).run();
  budget.queriesLeft -= 1;
}
