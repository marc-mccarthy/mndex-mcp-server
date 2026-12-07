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
