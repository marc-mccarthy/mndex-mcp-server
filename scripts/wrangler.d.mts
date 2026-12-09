type Env = Readonly<Record<string, string | undefined>>;

export const CLOUDFLARE_SETTINGS: readonly string[];

export const WORKER_SECRETS: readonly string[];

export const INGEST_RUNNER: {
  durable_objects: { bindings: { name: string; class_name: string }[] };
  exports: Record<string, { type: string; storage: string }>;
};

export function buildConfig(env: Env, root?: string): Record<string, unknown>;

export function childEnv(env: Env): Record<string, string>;

export function workerSecrets(env: Env): Record<string, string>;

export function migrationsArgs(configPath: string): string[];

export function devMigrationsArgs(configPath: string): string[];

export function devConfig<T extends { vars: Record<string, string> }>(config: T): T;

export function deployArgs(configPath: string, secretsPath?: string): string[];

export const PROD_DATA_PORT: number;

export const PROD_DATA_WARNING: string;

export function prodDataConfig(config: Record<string, unknown>): Record<string, unknown>;

export function prodDataArgs(configPath: string): string[];
