export const LIVE_USER_AGENT: string;
export const MAX_TICKS: number;

export function liveConfig(root?: string): Record<string, unknown> & { vars: Record<string, string> };

export function onlySources(args: string[], ids: string[]): string[] | null;

export function onlySeedSql(ids: string[], only: string[]): string;

export function untriedSources(ids: string[], states: { source_id: string }[]): string[];

export type SourceState = {
  source_id: string;
  last_success_at: string | null;
  last_error: string | null;
  rows_skipped?: number;
  last_warning?: string | null;
};
export type SourceResult = {
  id: string;
  result: 'ok' | 'partial' | 'error' | 'not run';
  rows: number;
  error: string | null;
  skipped: number;
  warning: string | null;
};

export function sourceResults(ids: string[], states: SourceState[], rowCounts: Map<string, number>): SourceResult[];

export function shorten(text: string, max?: number): string;
