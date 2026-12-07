import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  authorizePath,
  call,
  customerWithKey,
  type OAuthWorld,
  oauthWorld,
  openConsent,
  pkce,
  REDIRECT_URI,
  readConsent,
  register,
  submit,
} from './oauth-flow.js';

let world: OAuthWorld;
const grants = () => world.kv.keysStartingWith('grant:');

beforeEach(() => {
  world = oauthWorld();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('GET /oauth/authorize', () => {
  it('shows the client name, scope and redirect host, asks for the key, and completes nothing', async () => {
    const form = await openConsent(world, await register(world), pkce().challenge);
    expect(form.response.status).toBe(200);
    expect(form.html).toContain('<strong>Claude</strong> asks to use MNdex for you. This app registered itself');
    expect(form.html).toContain('scope <code>mndex</code>');
    expect(form.html).toContain('<strong>claude.ai</strong>');
    expect(form.html).toContain('<form method="post" action="/oauth/authorize">');
    expect(form.html).toContain('<input type="password" name="key" required autocomplete="off">');
    expect(form.html).toContain('<a href="/signup" target="_blank" rel="noopener">Get a free key</a>');
    expect(form.html).not.toContain('an app on your computer');
    expect(form.handle).not.toBe('');
    expect(form.cookie).toMatch(/^__Host-oauth-consent-/);
    const headers = form.response.headers;
    expect(headers.get('X-Frame-Options')).toBe('DENY');
    expect(headers.get('Content-Security-Policy')).toBe("frame-ancestors 'none'");
    expect(headers.get('Cache-Control')).toBe('no-store');
    expect(headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(grants()).toEqual([]);
  });

  it('escapes a hostile client name and warns when access goes to this computer', async () => {
    const redirect = 'http://localhost:3000/callback';
    const clientId = await register(world, '<script>alert("x")</script>', redirect);
    const form = await readConsent(await call(world, authorizePath(clientId, pkce().challenge, redirect)));
    expect(form.html).not.toContain('<script>');
    expect(form.html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
    expect(form.html).toContain('<strong>localhost</strong>');
    expect(form.html).toContain('This sends access to an app on your computer.');
  });

  it('renders an unknown client locally, never redirecting', async () => {
    const response = await call(world, authorizePath('nobody', pkce().challenge));
    expect(response.status).toBe(400);
    expect(response.headers.get('Location')).toBeNull();
    expect(await response.text()).toContain('<p>Invalid client_id</p>');
  });

  it('sends a validated client its error, with state', async () => {
    const clientId = await register(world);
    const path = authorizePath(clientId, pkce().challenge).replace('response_type=code', 'response_type=token');
    const response = await call(world, path);
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get('Location') ?? '');
    expect(`${location.origin}${location.pathname}`).toBe(REDIRECT_URI);
    expect(location.searchParams.get('error')).toBe('unsupported_response_type');
    expect(location.searchParams.get('state')).toBe('state-1');
  });

  it('renders a client metadata document it cannot fetch locally and logs why', async () => {
    vi.stubGlobal('Cloudflare', { compatibilityFlags: { global_fetch_strictly_public: true } });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('gone', { status: 404 })),
    );
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const response = await call(world, authorizePath('https://client.example/oauth/metadata.json', pkce().challenge));
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('This app could not be verified.');
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^\[mndex\] oauth client metadata failed: https:\/\/client\.example\//));
  });

  it('names the domain of a client that publishes a metadata document', async () => {
    const clientId = 'https://client.example/oauth/metadata.json';
    const redirect = 'https://client.example/callback';
    vi.stubGlobal('Cloudflare', { compatibilityFlags: { global_fetch_strictly_public: true } });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ client_id: clientId, client_name: 'Example', redirect_uris: [redirect], token_endpoint_auth_method: 'none' }),
      ),
    );
    const form = await readConsent(await call(world, authorizePath(clientId, pkce().challenge, redirect)));
    expect(form.response.status).toBe(200);
    expect(form.html).toContain('<strong>Example</strong> asks to use MNdex for you. It is published by <strong>client.example</strong>.');
  });

  it('lets a storage failure surface as an error, not a sign-in page', async () => {
    const clientId = await register(world);
    vi.spyOn(world.kv, 'put').mockRejectedValue(new Error('KV down'));
    await expect(call(world, authorizePath(clientId, pkce().challenge))).rejects.toThrow('KV down');
  });

  it('answers 405 for any method but GET or POST', async () => {
    const response = await call(world, '/oauth/authorize', { method: 'PUT' });
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('GET, POST');
  });
});

describe('POST /oauth/authorize', () => {
  it('completes with a good key: the grant names the customer and the client gets a code', async () => {
    const { customerId, key } = await customerWithKey(world);
    const form = await openConsent(world, await register(world), pkce().challenge);
    const response = await submit(world, form, { key: ` ${key} `, decision: 'approve' });
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get('Location') ?? '');
    expect(`${location.origin}${location.pathname}`).toBe(REDIRECT_URI);
    expect(location.searchParams.get('code')).toMatch(/.+/);
    expect(location.searchParams.get('state')).toBe('state-1');
    expect(location.searchParams.get('iss')).toBe('https://mndex.example');
    expect(response.headers.getSetCookie()).toEqual([expect.stringMatching(/^__Host-oauth-consent-[^=]+=; .*Max-Age=0/)]);
    expect(grants()).toEqual([expect.stringMatching(new RegExp(`^grant:${customerId}:`))]);
  });

  it('re-shows the form for an unknown key, completes nothing, and takes a good key on the new form', async () => {
    const { key } = await customerWithKey(world);
    const first = await openConsent(world, await register(world), pkce().challenge);
    const again = await readConsent(await submit(world, first, { key: 'mndex_wrong', decision: 'approve' }));
    expect(again.response.status).toBe(403);
    expect(again.html).toContain('No active API key matches.');
    expect(again.html).toContain('<strong>Claude</strong>');
    expect(again.handle).not.toBe(first.handle);
    expect(again.response.headers.getSetCookie()).toHaveLength(2);
    expect(grants()).toEqual([]);
    const done = await submit(world, again, { key, decision: 'approve' });
    expect(done.status).toBe(302);
    expect(grants()).toHaveLength(1);
  });

  it('refuses a revoked key', async () => {
    const { key } = await customerWithKey(world);
    await world.env.DB.prepare("UPDATE api_keys SET revoked_at = '2026-12-07T01:00:00Z'").run();
    const form = await openConsent(world, await register(world), pkce().challenge);
    expect((await submit(world, form, { key, decision: 'approve' })).status).toBe(403);
    expect(grants()).toEqual([]);
  });

  it('asks again for an empty key with a 400', async () => {
    const form = await openConsent(world, await register(world), pkce().challenge);
    const again = await readConsent(await submit(world, form, { key: '  ', decision: 'approve' }));
    expect(again.response.status).toBe(400);
    expect(again.html).toContain('Paste your MNdex API key.');
    expect(grants()).toEqual([]);
  });

  it('asks again when the form has no key field', async () => {
    const form = await openConsent(world, await register(world), pkce().challenge);
    expect((await submit(world, form, { decision: 'approve' })).status).toBe(400);
    expect(grants()).toEqual([]);
  });

  it('sends the client access_denied when the customer denies', async () => {
    const form = await openConsent(world, await register(world), pkce().challenge);
    const response = await submit(world, form, { decision: 'deny' });
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get('Location') ?? '');
    expect(location.searchParams.get('error')).toBe('access_denied');
    expect(location.searchParams.get('state')).toBe('state-1');
    expect(grants()).toEqual([]);
  });

  it('refuses a post without the browser-bound cookie, so another site cannot submit the form', async () => {
    const { key } = await customerWithKey(world);
    const form = await openConsent(world, await register(world), pkce().challenge);
    const response = await submit(world, { ...form, cookie: '' }, { key, decision: 'approve' });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('This authorization was not started in this browser');
    expect(grants()).toEqual([]);
  });

  it('uses a form once', async () => {
    const { key } = await customerWithKey(world);
    const form = await openConsent(world, await register(world), pkce().challenge);
    expect((await submit(world, form, { key, decision: 'approve' })).status).toBe(302);
    const replay = await submit(world, form, { key, decision: 'approve' });
    expect(replay.status).toBe(400);
    expect(await replay.text()).toContain('expired or was already used');
    expect(grants()).toHaveLength(1);
  });

  it('refuses a body that is not a form', async () => {
    const response = await call(world, '/oauth/authorize', { method: 'POST', body: 'decision=approve' });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('Missing transaction handle');
  });
});
