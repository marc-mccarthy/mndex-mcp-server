export const NEVER_DUE: string;
export const SMOKE_LICENSE: string;
export const SMOKE_PERMIT: string;
export const SMOKE_PERMIT_SOURCE: string;

export function localConfig(root?: string): Record<string, unknown>;

export function sourceIds(sourcesTs: string): string[];

export function hashKey(key: string): string;

export function seedSql(seed: { sources: string[]; proKey: string; freeKey: string; now: Date; permitAt: string }): string;

export function smokeEnv(): NodeJS.ProcessEnv;

export function wrangler(args: string[]): void;

export function freePort(): Promise<number>;

export function waitUntilReady(base: string, dev: import('node:child_process').ChildProcess): Promise<void>;

export function mcpClient(base: string, key?: string): Promise<import('@modelcontextprotocol/client').Client>;

export function callJson(
  client: import('@modelcontextprotocol/client').Client,
  name: string,
  args: Record<string, unknown>,
): Promise<{ isError: boolean; text: string; json: unknown }>;
