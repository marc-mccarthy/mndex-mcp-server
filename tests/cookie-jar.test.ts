import { describe, expect, it } from 'vitest';
import { withCookieJar } from '../src/ingest/cookie-jar.js';
import type { SourceFetch } from '../src/ingest/fetch.js';

interface Call {
  url: string;
  method: string;
  body: unknown;
  cookie: string | null;
  contentType: string | null;
  redirect: RequestRedirect | undefined;
}

function fakeFetch(responses: Record<string, () => Response>): { fetch: SourceFetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: SourceFetch = async (url, init = {}) => {
    const headers = new Headers(init.headers);
    calls.push({
      url,
      method: init.method ?? 'GET',
      body: init.body,
      cookie: headers.get('Cookie'),
      contentType: headers.get('Content-Type'),
      redirect: init.redirect,
    });
    const respond = responses[url];
    if (!respond) throw new Error(`unexpected ${url}`);
    return respond();
  };
  return { fetch, calls };
}

function redirect(status: number, location: string, cookies: string[] = []): Response {
  const headers = new Headers({ Location: location });
  for (const cookie of cookies) headers.append('Set-Cookie', cookie);
  return new Response('moved', { status, headers });
}

function ok(body: string, cookies: string[] = []): Response {
  const headers = new Headers();
  for (const cookie of cookies) headers.append('Set-Cookie', cookie);
  return new Response(body, { headers });
}

describe('withCookieJar', () => {
  it('keeps cookies across a redirect and on later requests, by domain', async () => {
    const { fetch, calls } = fakeFetch({
      'https://portal.example.us/list': () =>
        redirect(302, '/list?&', [
          'SESSION=abc!1; domain=.example.us; path=/; HttpOnly',
          'TS=x==; Path=/; Domain=.portal.example.us',
          'HOST=h; Path=/',
          'BAD; Path=/',
          'OTHER=o; Domain=elsewhere.com',
        ]),
      'https://portal.example.us/list?&': () => ok('grid', ['SESSION=def; domain=.example.us; path=/']),
      'https://sso.example.us/login': () => ok('sso'),
      'https://other.portal.example.us/x': () => ok('sub'),
    });
    const jarFetch = withCookieJar(fetch);
    const response = await jarFetch('https://portal.example.us/list');
    expect(await response.text()).toBe('grid');
    await jarFetch('https://sso.example.us/login');
    await jarFetch('https://other.portal.example.us/x');
    expect(calls.map(({ url, cookie, redirect }) => ({ url, cookie, redirect }))).toEqual([
      { url: 'https://portal.example.us/list', cookie: null, redirect: 'manual' },
      { url: 'https://portal.example.us/list?&', cookie: 'SESSION=abc!1; TS=x==; HOST=h', redirect: 'manual' },
      { url: 'https://sso.example.us/login', cookie: 'SESSION=def', redirect: 'manual' },
      { url: 'https://other.portal.example.us/x', cookie: 'SESSION=def; TS=x==', redirect: 'manual' },
    ]);
  });

  it('drops a cookie set to an empty value', async () => {
    const { fetch, calls } = fakeFetch({
      'https://a.example/1': () => ok('1', ['A=1', 'B=2']),
      'https://a.example/2': () => ok('2', ['A=; Max-Age=0']),
      'https://a.example/3': () => ok('3'),
    });
    const jarFetch = withCookieJar(fetch);
    await jarFetch('https://a.example/1');
    await jarFetch('https://a.example/2');
    await jarFetch('https://a.example/3');
    expect(calls.map((call) => call.cookie)).toEqual([null, 'A=1; B=2', 'B=2']);
  });

  it('turns a POST into a GET on 302 and 303, and keeps it on 307', async () => {
    const { fetch, calls } = fakeFetch({
      'https://a.example/post': () => redirect(307, 'https://a.example/again'),
      'https://a.example/again': () => redirect(302, 'https://a.example/done'),
      'https://a.example/done': () => ok('done'),
      'https://a.example/see': () => redirect(303, 'https://a.example/done'),
    });
    const jarFetch = withCookieJar(fetch);
    const form = { method: 'POST', body: 'ICAction=x', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } };
    await jarFetch('https://a.example/post', form);
    await jarFetch('https://a.example/see', { ...form, method: 'PUT' });
    expect(calls.map(({ url, method, body, contentType }) => ({ url, method, body, contentType }))).toEqual([
      { url: 'https://a.example/post', method: 'POST', body: 'ICAction=x', contentType: 'application/x-www-form-urlencoded' },
      { url: 'https://a.example/again', method: 'POST', body: 'ICAction=x', contentType: 'application/x-www-form-urlencoded' },
      { url: 'https://a.example/done', method: 'GET', body: undefined, contentType: null },
      { url: 'https://a.example/see', method: 'PUT', body: 'ICAction=x', contentType: 'application/x-www-form-urlencoded' },
      { url: 'https://a.example/done', method: 'GET', body: undefined, contentType: null },
    ]);
  });

  it('returns a redirect with no Location as is', async () => {
    const { fetch } = fakeFetch({ 'https://a.example/x': () => new Response(null, { status: 302 }) });
    const response = await withCookieJar(fetch)('https://a.example/x');
    expect(response.status).toBe(302);
  });

  it('stops after too many redirects', async () => {
    const { fetch, calls } = fakeFetch({ 'https://a.example/loop': () => redirect(301, 'https://a.example/loop') });
    await expect(withCookieJar(fetch)('https://a.example/loop')).rejects.toThrow('More than 10 redirects from https://a.example/loop');
    expect(calls).toHaveLength(11);
  });
});
