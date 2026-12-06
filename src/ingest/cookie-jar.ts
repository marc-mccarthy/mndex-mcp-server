import type { SourceFetch } from './fetch.js';

interface Cookie {
  name: string;
  value: string;
  domain: string;
  hostOnly: boolean;
}

const MAX_REDIRECTS = 10;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

function parseSetCookie(header: string, host: string): Cookie | null {
  const [pair, ...attributes] = header.split(';');
  const eq = pair.indexOf('=');
  if (eq < 1) return null;
  const domainAttribute = attributes.map((attribute) => attribute.trim().split('=')).find(([key]) => key.toLowerCase() === 'domain')?.[1];
  const domain = domainAttribute?.trim().replace(/^\./, '').toLowerCase();
  if (domain && host !== domain && !host.endsWith(`.${domain}`)) return null;
  return { name: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim(), domain: domain || host, hostOnly: !domain };
}

function matches(cookie: Cookie, host: string): boolean {
  return host === cookie.domain || (!cookie.hostOnly && host.endsWith(`.${cookie.domain}`));
}

// PeopleSoft and SSO portals set session cookies on a redirect, and fetch drops them, so each hop goes through the jar.
export function withCookieJar(sourceFetch: SourceFetch): SourceFetch {
  const jar = new Map<string, Cookie>();
  const store = (response: Response, host: string) => {
    for (const header of response.headers.getSetCookie()) {
      const cookie = parseSetCookie(header, host);
      if (!cookie) continue;
      const key = `${cookie.domain};${cookie.name}`;
      if (cookie.value === '') jar.delete(key);
      else jar.set(key, cookie);
    }
  };
  return async (url, init = {}) => {
    let current = url;
    let method = init.method ?? 'GET';
    let body = init.body;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const host = new URL(current).hostname.toLowerCase();
      const headers = new Headers(init.headers);
      const cookies = [...jar.values()].filter((cookie) => matches(cookie, host));
      if (body === undefined) headers.delete('Content-Type');
      if (cookies.length) headers.set('Cookie', cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; '));
      const response = await sourceFetch(current, { ...init, method, body, headers, redirect: 'manual' });
      store(response, host);
      const location = response.headers.get('Location');
      if (!REDIRECTS.has(response.status) || !location) return response;
      await response.body?.cancel();
      current = new URL(location, current).href;
      if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === 'POST')) {
        method = 'GET';
        body = undefined;
      }
    }
    throw new Error(`More than ${MAX_REDIRECTS} redirects from ${url}`);
  };
}
