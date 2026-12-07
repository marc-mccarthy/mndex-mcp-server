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

export const dollars = (cents: number | null) => (cents === null ? null : cents / 100);

export class Query {
  readonly where: string[] = ['removed_at IS NULL'];
  readonly values: unknown[] = [];

  add(clause: string, ...params: unknown[]): void {
    this.where.push(clause);
    this.values.push(...params);
  }
}

export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}
