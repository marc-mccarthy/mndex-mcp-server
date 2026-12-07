export const SERVE_PORT: number;
export const SERVE_PERSIST: string;

export function serveArgs(configPath: string, persist: string, port?: number): string[];

export function connectHelp(port?: number): string;
