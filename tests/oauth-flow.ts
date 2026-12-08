import { createHash, randomBytes } from 'node:crypto';
import { expect } from 'vitest';
import { createApiKey, createCustomer } from '../src/billing/keys.js';
import type { Env } from '../src/env.js';
import worker from '../src/worker.js';
import { createTestDb } from './d1.js';
import { kvBinding, MemoryKv } from './kv.js';

export const ORIGIN = 'https://mndex.example';
export const REDIRECT_URI = 'https://claude.ai/api/mcp/auth_callback';
const NOW = '2026-12-07T00:00:00Z';

export interface OAuthWorld {
  env: Env;
  kv: MemoryKv;
}

export function oauthWorld(): OAuthWorld {
  const kv = new MemoryKv();
  return { kv, env: { DB: createTestDb(), OAUTH_KV: kvBinding(kv) } as Env };
}

const ctx = () => ({ waitUntil: () => {}, passThroughOnException: () => {}, props: {} }) as unknown as ExecutionContext;

export function call(world: OAuthWorld, path: string, init?: RequestInit, origin = ORIGIN): Promise<Response> {
  const request = new Request(`${origin}${path}`, init) as Parameters<typeof worker.fetch>[0];
  return Promise.resolve(worker.fetch(request, world.env, ctx()));
}

export async function customerWithKey(world: OAuthWorld, plan = 'free'): Promise<{ customerId: number; key: string }> {
  const customerId = await createCustomer(world.env.DB, `${randomBytes(4).toString('hex')}@example.com`, NOW);
  await world.env.DB.prepare('UPDATE customers SET plan = ? WHERE id = ?').bind(plan, customerId).run();
  const { key } = await createApiKey(world.env.DB, customerId, NOW);
  return { customerId, key };
}

export async function register(world: OAuthWorld, clientName = 'Claude', redirectUri = REDIRECT_URI): Promise<string> {
  const response = await call(world, '/oauth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: clientName,
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    }),
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as { client_id: string }).client_id;
}

export function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

export function authorizePath(clientId: string, challenge: string, redirectUri = REDIRECT_URI): string {
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'state-1',
    scope: 'mndex',
    resource: `${ORIGIN}/oauth/mcp`,
  });
  return `/oauth/authorize?${query}`;
}

export interface ConsentForm {
  response: Response;
  html: string;
  handle: string;
  cookie: string;
}

// The handle in the form and the cookie that binds it to this browser, as the browser would send them back.
export async function readConsent(response: Response): Promise<ConsentForm> {
  const html = await response.text();
  const handle = /name="handle" value="([^"]+)"/.exec(html)?.[1] ?? '';
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .filter((pair) => !pair.endsWith('='))
    .join('; ');
  return { response, html, handle, cookie };
}

export async function openConsent(world: OAuthWorld, clientId: string, challenge: string): Promise<ConsentForm> {
  return readConsent(await call(world, authorizePath(clientId, challenge)));
}

export function submit(world: OAuthWorld, form: ConsentForm, fields: Record<string, string>): Promise<Response> {
  return call(world, '/oauth/authorize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: form.cookie },
    body: new URLSearchParams({ handle: form.handle, ...fields }),
  });
}

export async function exchange(world: OAuthWorld, clientId: string, code: string, verifier: string) {
  const response = await call(world, '/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      code_verifier: verifier,
      redirect_uri: REDIRECT_URI,
    }),
  });
  expect(response.status).toBe(200);
  return (await response.json()) as Tokens;
}

export interface Tokens {
  access_token: string;
  refresh_token: string;
  scope: string;
}

export function refresh(world: OAuthWorld, clientId: string, refreshToken: string): Promise<Response> {
  return call(world, '/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', client_id: clientId, refresh_token: refreshToken }),
  });
}

// Registers a client, signs in with the key and trades the code for tokens.
export async function signInTokens(world: OAuthWorld, key: string): Promise<Tokens & { clientId: string }> {
  const clientId = await register(world);
  const { verifier, challenge } = pkce();
  const form = await openConsent(world, clientId, challenge);
  const done = await submit(world, form, { key, decision: 'approve' });
  expect(done.status).toBe(302);
  const code = new URL(done.headers.get('Location') ?? '').searchParams.get('code') ?? '';
  return { clientId, ...(await exchange(world, clientId, code, verifier)) };
}

export const signIn = async (world: OAuthWorld, key: string): Promise<string> => (await signInTokens(world, key)).access_token;
