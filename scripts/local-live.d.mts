export const LIVE_USER_AGENT: string;
export const MAX_TICKS: number;

export function liveConfig(root?: string): Record<string, unknown> & { vars: Record<string, string> };

export function untriedSources(ids: string[], states: { source_id: string }[]): string[];

export type SourceState = { source_id: string; last_success_at: string | null; last_error: string | null };
export type SourceResult = { id: string; result: 'ok' | 'partial' | 'error' | 'not run'; rows: number; error: string | null };

export function sourceResults(ids: string[], states: SourceState[], rowCounts: Map<string, number>): SourceResult[];

export function shorten(text: string, max?: number): string;
