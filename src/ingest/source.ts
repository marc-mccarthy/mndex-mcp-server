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

export function hasBudget(budget: Budget): boolean {
  return budget.queriesLeft > 0 && Date.now() < budget.deadline;
}
