import type { Env } from '../env.js';
import { errorMessage } from './result.js';

const LIVE_TIMEOUT_MS = 20_000;

export async function fetchLiveJson(env: Env, sourceName: string, url: string): Promise<unknown> {
  const userAgent = env.SOURCE_USER_AGENT?.trim();
  if (!userAgent) throw new Error('SOURCE_USER_AGENT is empty; set it in the MNdex 1Password item');
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { 'User-Agent': userAgent, Accept: 'application/json' },
      signal: AbortSignal.timeout(LIVE_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(`${sourceName} did not answer: ${errorMessage(error)}`);
  }
  if (!response.ok) throw new Error(`${sourceName} answered HTTP ${response.status}`);
  try {
    return await response.json();
  } catch {
    throw new Error(`${sourceName} sent a response that is not JSON`);
  }
}

// A live tool's answer, kept in live_cache under key for ttlSeconds (DATA DESIGN 8).
export async function cachedAnswer<T>(db: D1Database, key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
  const now = new Date();
  const hit = await db
    .prepare('SELECT body FROM live_cache WHERE key = ? AND expires_at > ?')
    .bind(key, now.toISOString())
    .first<{ body: string }>();
  if (hit !== null) return JSON.parse(hit.body) as T;
  const answer = await load();
  await db
    .prepare(
      'INSERT INTO live_cache (key, body, expires_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET body = excluded.body, expires_at = excluded.expires_at',
    )
    .bind(key, JSON.stringify(answer), new Date(now.getTime() + ttlSeconds * 1000).toISOString())
    .run();
  return answer;
}
