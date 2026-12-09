import type { Env } from '../env.js';

export type SourceFetch = (url: string, init?: RequestInit) => Promise<Response>;

const FETCH_TIMEOUT_MS = 120_000;
const RETRY_AFTER_MS = 2_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const ORACLE_BI_HOST = 'transparency.systems.state.mn.us';
const EAGAN_HOST = /(^|\.)cityofeagan\.com$/;
const COMPATIBLE_WRAPPER = /^Mozilla\/5\.0 \(compatible; ([^;)]+)(?:; ?([^)]*))?\)/;

// Two sites refuse the owner's agent, each checked live (docs/sources/mmb-transparency.md, eagan-bids.md): Oracle BI
// wants a browser product token, and Eagan's site drops a connection whose agent starts "Mozilla/5.0 (compatible;".
function agentFor(host: string, agent: string): string {
  if (host === ORACLE_BI_HOST) return `${agent} Firefox/156.0`;
  if (EAGAN_HOST.test(host))
    return agent.replace(COMPATIBLE_WRAPPER, (_all, name: string, note?: string) => (note ? `${name} (${note})` : name));
  return agent;
}

// Every source request goes through here: the owner's User-Agent (per site where one refuses it), a timeout,
// SOURCE_REQUEST_DELAY_MS between two requests to one host, and one more try when the connection drops before any
// answer.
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
    headers.set('User-Agent', agentFor(host, userAgent));
    // A Worker's fetch reads through Cloudflare's cache, which keeps .csv, .pdf and similar answers for hours, and some
    // sites reuse one export URL for every query; a source must always read what the site serves now.
    const send = () => fetch(url, { ...init, headers, cache: 'no-store', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    try {
      return await send();
    } catch (error) {
      // A server that closes a kept-alive connection drops the next request on it ("Network connection lost."); a new
      // connection works. A timeout is not retried: the site was slow, not gone.
      if (error instanceof Error && error.name === 'TimeoutError') throw error;
      await sleep(Math.max(RETRY_AFTER_MS, delayMs));
      lastRequestAt.set(host, Date.now());
      return send();
    }
  };
}
