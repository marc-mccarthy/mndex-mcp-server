export const STALE_LOAD_HOURS: number;

export interface HealthChecks {
  smokeError?: string;
  statusError?: string;
  status?: {
    database: string;
    last_load_at: string | null;
    sources?: { source_id: string; last_error: string | null }[];
  } | null;
}

export function healthProblems(checks: HealthChecks, now: number): string[];

export function healthReport(problems: string[]): string;
