export const MAX_STALLS: number;
export const DONE_MARK: string;
export const ALLOWED_TOOLS: readonly string[];
export function isComplete(progress: string): boolean;
export function claudeArgs(prompt: string): string[];
export function nextStalls(stalls: number, before: string, after: string): number;
