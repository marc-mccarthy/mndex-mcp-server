export const NEVER_DUE: string;
export const SMOKE_LICENSE: string;
export const SMOKE_PERMIT: string;
export const SMOKE_PERMIT_SOURCE: string;

export function localConfig(root?: string): Record<string, unknown>;

export function sourceIds(sourcesTs: string): string[];

export function hashKey(key: string): string;

export function seedSql(seed: { sources: string[]; proKey: string; freeKey: string; now: Date; permitAt: string }): string;
