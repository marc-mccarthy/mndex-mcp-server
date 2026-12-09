import type { CallToolResult } from '@modelcontextprotocol/server';

export function jsonResult(body: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(body) }] };
}

export function errorResult(message: string): CallToolResult {
  return { content: [{ type: 'text', text: message }], isError: true };
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// A failure whose message is safe and useful to show the caller: an outside source that did not answer, or input
// the caller can change. Any other error may carry D1 or SQL text, so callers only see DATABASE_FAILED.
export class ToolError extends Error {}

export const DATABASE_FAILED = 'The database could not answer; try again shortly.';

export function failureResult(tool: string, error: unknown): CallToolResult {
  console.error(`[mndex] ${tool} failed: ${errorMessage(error)}`);
  return errorResult(error instanceof ToolError ? `${tool} failed: ${error.message}` : DATABASE_FAILED);
}

export const dollars = (cents: number | null) => (cents === null ? null : cents / 100);

// A schema pattern checks only the shape, so 2026-13-01 or 2026-11-31 must also read back as the same date.
function isRealDate(text: string): boolean {
  const iso = text.length === 10 ? `${text}T00:00:00Z` : text;
  const date = new Date(iso);
  return !Number.isNaN(date.getTime()) && date.toISOString() === iso.replace(/Z$/, '.000Z');
}

// The first given date (YYYY-MM-DD or YYYY-MM-DDTHH:MM:SSZ) that is not a real one, as an error for the caller.
export function dateError(dates: Record<string, string | undefined>): string | null {
  for (const [name, value] of Object.entries(dates)) {
    if (value !== undefined && !isRealDate(value)) return `${name} is not a real date: ${value}`;
  }
  return null;
}

export class Query {
  readonly where: string[];
  readonly values: unknown[] = [];

  constructor(table = '') {
    this.where = [`${table === '' ? '' : `${table}.`}removed_at IS NULL`];
  }

  add(clause: string, ...params: unknown[]): void {
    this.where.push(clause);
    this.values.push(...params);
  }
}

export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

// A normalized name equal to norm, or in [norm + ' ', norm + '!'), starts with norm's whole words; the range keeps the index.
export function wordPrefix(norm: string): string[] {
  return [norm, `${norm} `, `${norm}!`];
}

export const startsWithWords = (column: string) => `(${column} = ? OR (${column} >= ? AND ${column} < ?))`;
