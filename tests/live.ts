import { vi } from 'vitest';

export const LIVE_ENV = { SOURCE_USER_AGENT: 'MNdex test (owner@example.test)' };

export function mockFetch(answer: () => Response | Promise<Response>) {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => answer());
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

export const json = (body: unknown) => () => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
