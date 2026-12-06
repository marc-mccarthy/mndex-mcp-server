import type { Env } from '../env.js';

export type SourceFetch = (url: string, init?: RequestInit) => Promise<Response>;

const FETCH_TIMEOUT_MS = 120_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Every source request goes through here: the owner's User-Agent, a timeout, and SOURCE_REQUEST_DELAY_MS between two requests to one host.
export function createSourceFetch(env: Env): SourceFetch {
  const delayMs = Number(env.SOURCE_REQUEST_DELAY_MS);
  if (!(delayMs >= 0)) throw new Error(`SOURCE_REQUEST_DELAY_MS must be a number of milliseconds, got "${env.SOURCE_REQUEST_DELAY_MS}"`);
  const userAgent = env.SOURCE_USER_AGENT?.trim();
  if (!userAgent) throw new Error('SOURCE_USER_AGENT is empty; set it in the MNdex 1Password item');
  const lastRequestAt = new Map<string, number>();
  return async (url, init = {}) => {
    const host = new URL(url).host;
    const last = lastRequestAt.get(host);
    if (last !== undefined) {
      const wait = last + delayMs - Date.now();
      if (wait > 0) await sleep(wait);
    }
    lastRequestAt.set(host, Date.now());
    const headers = new Headers(init.headers);
    headers.set('User-Agent', userAgent);
    return fetch(url, { ...init, headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  };
}
