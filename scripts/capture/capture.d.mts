export type CaptureArgs = { source: string; url: string; settleMs: number } | { source: string; session: string } | { error: string };

export function parseArgs(args: readonly string[]): CaptureArgs;
export function harName(url: string, at: Date): string;
