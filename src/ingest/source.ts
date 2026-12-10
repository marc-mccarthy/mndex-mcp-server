import type { SourceFetch } from './fetch.js';
import type { Skips } from './skips.js';

export interface Budget {
  deadline: number;
  queriesLeft: number;
}

export interface IngestContext {
  db: D1Database;
  fetch: SourceFetch;
  now: string;
  cursor: string | null;
  firstLoad: boolean;
  budget: Budget;
  skips?: Skips;
}

export interface IngestResult {
  done: boolean;
  cursor: string | null;
  rowsChanged: number;
}

export interface IngestSource {
  id: string;
  intervalHours: number;
  run(context: IngestContext): Promise<IngestResult>;
  // The source keeps unreadable reports on its cursor (readOrRetry), so a run failed for too many skips still saves it.
  retriesSkippedReports?: true;
}

// A source's last_error from its claim until its run saves a result or an error: true while it runs, and left behind
// when the run dies.
export const RUN_UNFINISHED = 'a run started at';

export function runUnfinished(startedAt: string): string {
  return `${RUN_UNFINISHED} ${startedAt} and has not finished`;
}

export function hasBudget(budget: Budget): boolean {
  return budget.queriesLeft > 0 && Date.now() < budget.deadline;
}
