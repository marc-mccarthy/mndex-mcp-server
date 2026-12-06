type Env = Readonly<Record<string, string | undefined>>;

export const CLOUDFLARE_SETTINGS: readonly string[];

export function buildConfig(env: Env, root?: string): Record<string, unknown>;

export function childEnv(env: Env): Record<string, string>;
