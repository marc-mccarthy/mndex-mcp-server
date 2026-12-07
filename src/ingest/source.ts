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
}

export function hasBudget(budget: Budget): boolean {
  return budget.queriesLeft > 0 && Date.now() < budget.deadline;
}
