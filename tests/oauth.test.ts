import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const handlers: { factory: () => unknown; request?: Request }[] = [];
vi.mock('@modelcontextprotocol/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@modelcontextprotocol/server')>()),
  createMcpHandler: (factory: () => unknown) => {
    const handler: (typeof handlers)[number] = { factory };
    handlers.push(handler);
    return {
      fetch: async (request: Request) => {
        handler.request = request;
        return new Response('from the handler');
      },
    };
  },
}));

const createMndexServerMock = vi.fn();
vi.mock('../src/server.js', () => ({ createMndexServer: (...args: unknown[]) => createMndexServerMock(...args) }));

import type { Access } from '../src/billing/metering.js';
import { isOAuthPath, REFRESH_IDLE_SECONDS, refreshLifetime, SIGN_IN_MAX_SECONDS } from '../src/billing/oauth.js';
import {
  call,
  customerWithKey,
  type OAuthWorld,
  oauthWorld,
  openConsent,
  pkce,
  REDIRECT_URI,
  refresh,
  register,
  signIn,
  signInTokens,
  submit,
  type Tokens,
} from './oauth-flow.js';

let world: OAuthWorld;

const DAY_SECONDS = 86_400;
const grantKeys = () => world.kv.keysStartingWith('grant:');

beforeEach(() => {
  world = oauthWorld();
  handlers.length = 0;
  createMndexServerMock.mockReset();
});

const mcpPost = (token?: string, path = '/oauth/mcp') =>
  call(world, path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }) },
    body: '{}',
  });

function accessOfLastCall(): Access {
  handlers.at(-1)?.factory();
  return createMndexServerMock.mock.calls.at(-1)?.[1] as Access;
}

describe('OAuth routing', () => {
  it('sends /oauth/* and the OAuth well-known documents to the provider, and nothing else', () => {
    for (const path of ['/oauth/mcp', '/oauth/token', '/oauth/authorize', '/.well-known/oauth-protected-resource/oauth/mcp']) {
      expect(isOAuthPath(path)).toBe(true);
    }
    for (const path of [
      '/',
      '/mcp',
      '/mcp/k/mndex_x',
      '/signup',
      '/welcome',
      '/billing',
      '/stripe/webhook',
      '/terms',
      '/privacy',
      '/oauth',
    ]) {
      expect(isOAuthPath(path)).toBe(false);
    }
  });

  it('leaves /mcp as it was: an OAuth token is not an API key there', async () => {
    const { key } = await customerWithKey(world);
    const token = await signIn(world, key);
    const response = await mcpPost(token, '/mcp');
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'unknown or revoked API key' });
    expect(handlers).toHaveLength(0);
  });

  it('answers 404 for an /oauth path it does not serve', async () => {
    expect((await call(world, '/oauth/nope')).status).toBe(404);
  });

  it('refuses OAuth over plain http except on this computer', async () => {
    const response = await call(world, '/oauth/mcp', { method: 'POST' }, 'http://mndex.example');
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'invalid_request', error_description: 'OAuth needs https' });
    expect((await call(world, '/oauth/mcp', { method: 'POST' }, 'http://127.0.0.1:8787')).status).toBe(401);
  });
});

describe('OAuth discovery', () => {
  it('publishes the protected resource metadata for /oauth/mcp, naming this origin as its authorization server', async () => {
    const response = await call(world, '/.well-known/oauth-protected-resource/oauth/mcp');
    expect(await response.json()).toEqual({
      resource: 'https://mndex.example/oauth/mcp',
      authorization_servers: ['https://mndex.example'],
      scopes_supported: ['mndex'],
      bearer_methods_supported: ['header'],
      resource_name: 'MNdex',
    });
  });

  it('publishes the authorization server metadata with the MNdex endpoints', async () => {
    const metadata = (await (await call(world, '/.well-known/oauth-authorization-server')).json()) as Record<string, unknown>;
    expect(metadata).toMatchObject({
      issuer: 'https://mndex.example',
      authorization_endpoint: 'https://mndex.example/oauth/authorize',
      token_endpoint: 'https://mndex.example/oauth/token',
      registration_endpoint: 'https://mndex.example/oauth/register',
      scopes_supported: ['mndex'],
      code_challenge_methods_supported: ['S256'],
      client_id_metadata_document_supported: false,
    });
  });

  it('challenges a call without a token with a 401 that points at the metadata', async () => {
    const response = await mcpPost();
    expect(response.status).toBe(401);
    expect(response.headers.get('WWW-Authenticate')).toBe(
      'Bearer realm="OAuth", resource_metadata="https://mndex.example/.well-known/oauth-protected-resource/oauth/mcp", scope="mndex"',
    );
    expect(handlers).toHaveLength(0);
  });

  it('refuses a token it did not issue', async () => {
    const response = await mcpPost('1:2:3');
    expect(response.status).toBe(401);
    expect(response.headers.get('WWW-Authenticate')).toContain('error="invalid_token"');
  });
});

describe('/oauth/mcp with a token', () => {
  it('serves MCP as the customer the token names, on their plan, metered like their key', async () => {
    const { customerId, key } = await customerWithKey(world, 'pro');
    const token = await signIn(world, key);
    expect(await (await mcpPost(token)).text()).toBe('from the handler');
    const access = accessOfLastCall();
    expect(access.caller).toEqual({ subject: `customer:${customerId}`, customerId, plan: expect.objectContaining({ id: 'pro' }) });
    expect(access.upgradeUrl).toBe('https://mndex.example/');
    expect(await access.meter()).toBeNull();
    expect(await world.env.DB.prepare('SELECT subject, calls FROM usage').first()).toEqual({ subject: `customer:${customerId}`, calls: 1 });
  });

  it('refuses the token once the customer has no active key, revokes its grant, and challenges to sign in again', async () => {
    const { key } = await customerWithKey(world);
    const tokens = await signInTokens(world, key);
    await world.env.DB.prepare("UPDATE api_keys SET revoked_at = '2026-12-07T01:00:00Z'").run();
    const response = await mcpPost(tokens.access_token);
    expect(response.status).toBe(401);
    expect(response.headers.get('WWW-Authenticate')).toBe(
      'Bearer realm="OAuth", resource_metadata="https://mndex.example/.well-known/oauth-protected-resource/oauth/mcp", error="invalid_token", scope="mndex"',
    );
    expect(await response.json()).toEqual({ error: 'invalid_token', error_description: 'The MNdex account has no active API key' });
    expect(handlers).toHaveLength(0);
    expect(grantKeys()).toEqual([]);
    expect(world.kv.keysStartingWith('token:')).toEqual([]);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const refreshed = await refresh(world, tokens.clientId, tokens.refresh_token);
    expect(refreshed.status).toBe(400);
    expect(await refreshed.json()).toMatchObject({ error: 'invalid_grant' });
  });

  it('still refuses when the token lapses between its check and the revocation', async () => {
    const { key } = await customerWithKey(world);
    const token = await signIn(world, key);
    await world.env.DB.prepare("UPDATE api_keys SET revoked_at = '2026-12-07T01:00:00Z'").run();
    const get = world.kv.get.bind(world.kv);
    let tokenReads = 0;
    vi.spyOn(world.kv, 'get').mockImplementation(async (name, type) =>
      name.startsWith('token:') && ++tokenReads > 1 ? null : get(name, type),
    );
    expect((await mcpPost(token)).status).toBe(401);
    expect(grantKeys()).toHaveLength(1);
  });

  it('refuses the token when the account is gone', async () => {
    const { customerId, key } = await customerWithKey(world);
    const token = await signIn(world, key);
    await world.env.DB.prepare('DELETE FROM api_keys WHERE customer_id = ?').bind(customerId).run();
    await world.env.DB.prepare('DELETE FROM customers WHERE id = ?').bind(customerId).run();
    expect((await mcpPost(token)).status).toBe(401);
    expect(handlers).toHaveLength(0);
  });

  it('never issues a token without the mndex scope, so a token alone decides access', async () => {
    const { key } = await customerWithKey(world);
    const clientId = await register(world);
    const { verifier, challenge } = pkce();
    const done = await submit(world, await openConsent(world, clientId, challenge), { key, decision: 'approve' });
    const code = new URL(done.headers.get('Location') ?? '').searchParams.get('code') ?? '';
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const narrowed = await call(world, '/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        code_verifier: verifier,
        redirect_uri: REDIRECT_URI,
        scope: 'offline_access',
      }),
    });
    expect(narrowed.status).toBe(400);
    expect(await narrowed.json()).toMatchObject({ error: 'invalid_scope' });
  });
});

describe('sign-in lifetime', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('gives each refresh 30 days, but never past a year after sign-in', () => {
    expect(refreshLifetime(0, 0)).toBe(REFRESH_IDLE_SECONDS);
    expect(refreshLifetime(0, SIGN_IN_MAX_SECONDS - 10 * DAY_SECONDS)).toBe(10 * DAY_SECONDS);
    expect(refreshLifetime(0, SIGN_IN_MAX_SECONDS - 60)).toBe(60);
  });

  it('stays signed in while used every 30 days, and ends a year after sign-in', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.parse('2027-01-01T00:00:00Z') / 1000;
    vi.setSystemTime(start * 1000);
    const { key } = await customerWithKey(world);
    const tokens = await signInTokens(world, key);
    const grantExpiry = () => JSON.parse(world.kv.entries.get(grantKeys()[0])?.value ?? 'null').expiresAt;
    expect(grantExpiry()).toBe(start + REFRESH_IDLE_SECONDS);
    let refreshToken = tokens.refresh_token;
    for (let day = 29; day <= 348; day += 29) {
      vi.setSystemTime((start + day * DAY_SECONDS) * 1000);
      const response = await refresh(world, tokens.clientId, refreshToken);
      expect(response.status).toBe(200);
      refreshToken = ((await response.json()) as Tokens).refresh_token;
      expect(grantExpiry()).toBe(start + Math.min(day * DAY_SECONDS + REFRESH_IDLE_SECONDS, SIGN_IN_MAX_SECONDS));
    }
    vi.setSystemTime((start + SIGN_IN_MAX_SECONDS - 30) * 1000);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const late = await refresh(world, tokens.clientId, refreshToken);
    expect(late.status).toBe(400);
    expect(await late.json()).toEqual({ error: 'invalid_grant', error_description: 'Refresh token has expired' });
  });
});
