import { vi } from 'vitest';

export const LIVE_ENV = { SOURCE_USER_AGENT: 'MNdex test (owner@example.test)' };

export function mockFetch(answer: (url: string) => Response | Promise<Response>) {
  const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => answer(url));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

export const json = (body: unknown) => () => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
