export interface RecordUpsert {
  touch: string;
  upsert: string;
  touchBinds: number;
}

interface Options {
  // Columns the upsert sets that content_hash leaves out, each with the SQL of its incoming value, in the upsert's
  // bind positions (?8 is the first column value).
  unhashed?: Record<string, string>;
  // A condition both statements must meet, given the SQL of the incoming source_as_of.
  when?: (asOf: string) => string;
}

// D1 bills a written row again for every index that holds a column in the SET list, changed or not. So an unchanged
// record gets `touch`, which sets only the unindexed fetched_at (and source_as_of where the upsert sets it), and
// `upsert` skips it. `insert` is the upsert up to the end of its SET list. At most one of the two writes each record (neither when `when` fails)
// and returns the changed_at the unfiltered upsert would have.
export function recordUpsert(insert: string, { unhashed = {}, when }: Options = {}): RecordUpsert {
  const table = (/^INSERT INTO (\w+)/.exec(insert) as RegExpExecArray)[1];
  const asOf = insert.includes('source_as_of = excluded.source_as_of') ? ', source_as_of = ?4' : '';
  const columns = Object.keys(unhashed);
  const same = columns.map((column) => ` AND ${column} IS (${unhashed[column]})`).join('');
  const differs = columns.map((column) => ` OR ${table}.${column} IS NOT excluded.${column}`).join('');
  const touch = `UPDATE ${table} SET fetched_at = ?3${asOf}
  WHERE source_id = ?1 AND source_record_id = ?2 AND content_hash = ?5 AND removed_at IS NULL${same}${
    when === undefined ? '' : ` AND ${when('?4')}`
  }
  RETURNING changed_at`;
  const upsert = `${insert}
  WHERE ${when === undefined ? '' : `${when('excluded.source_as_of')} AND `}(${table}.content_hash IS NOT excluded.content_hash
    OR ${table}.removed_at IS NOT NULL${differs})
  RETURNING changed_at`;
  const touchBinds = Math.max(...Array.from(touch.matchAll(/\?(\d+)/g), (match) => Number(match[1])));
  return { touch, upsert, touchBinds };
}

// `binds` are the upsert's: source id, record id, fetched_at, source_as_of, content hash, first_seen_at, changed_at,
// then the column values. The touch goes first: after the upsert it would match the row the upsert just wrote.
export function upsertStatements(db: D1Database, { touch, upsert, touchBinds }: RecordUpsert, ...binds: unknown[]): D1PreparedStatement[] {
  return [db.prepare(touch).bind(...binds.slice(0, touchBinds)), db.prepare(upsert).bind(...binds)];
}
