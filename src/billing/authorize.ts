import {
  AuthorizationError,
  type AuthRequest,
  CimdFetchError,
  type ConsentDescription,
  type OAuthHelpers,
} from '@cloudflare/workers-oauth-provider';
import type { Env } from '../env.js';
import { escapeHtml, formFields, htmlPage } from '../pages/html.js';
import { customerForKey } from './metering.js';

export const OAUTH_SCOPE = 'mndex';
export const AUTHORIZE_PATH = '/oauth/authorize';

export interface OAuthProps {
  customerId: number;
  // Unix seconds; a sign-in's refreshes stop a year after it (src/billing/oauth.ts).
  signedInAt: number;
}

// The page URL carries the client's state and PKCE challenge: keep it out of Referer headers and caches.
const PRIVATE = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };

function clientOrigin(details: ConsentDescription): string {
  return details.clientDomain === undefined
    ? 'This app registered itself, so its name is not verified.'
    : `It is published by <strong>${escapeHtml(details.clientDomain)}</strong>.`;
}

function consentBody(details: ConsentDescription, handle: string, notice: string): string {
  const loopback = details.redirectIsLoopback
    ? '<p><strong>This sends access to an app on your computer.</strong> Continue only if you just started signing in from it.</p>\n'
    : '';
  return `${notice === '' ? '' : `<p><strong>${escapeHtml(notice)}</strong></p>\n`}<p><strong>${escapeHtml(details.clientName)}</strong> asks to use MNdex for you. ${clientOrigin(details)}</p>
<p>Access (scope <code>${OAUTH_SCOPE}</code>: every MNdex tool, on your key's plan, limits, watchlists and alerts) will be sent to
<strong>${escapeHtml(details.redirectHost)}</strong>.</p>
${loopback}<form method="post" action="${AUTHORIZE_PATH}">
<input type="hidden" name="handle" value="${escapeHtml(handle)}">
<label>MNdex API key <input type="password" name="key" required autocomplete="off"></label>
<button type="submit" name="decision" value="approve">Allow</button>
<button type="submit" name="decision" value="deny" formnovalidate>Deny</button>
</form>
<p>No key yet? <a href="/signup" target="_blank" rel="noopener">Get a free key</a> in a new tab, then paste it here.</p>`;
}

// Set-Cookie is copied one by one: a page can carry two consent cookies (the old one cleared, the new one set).
function withHeaders(response: Response, sources: Headers[]): Response {
  for (const headers of sources) {
    headers.forEach((value, name) => {
      if (name !== 'set-cookie') response.headers.set(name, value);
    });
    for (const cookie of headers.getSetCookie()) response.headers.append('Set-Cookie', cookie);
  }
  return response;
}

async function consentPage(oauth: OAuthHelpers, request: AuthRequest, status: number, notice: string, headers: Headers[] = []) {
  const details = await oauth.describeConsent(request);
  const consent = await oauth.beginConsent(request);
  const page = htmlPage(status, 'Sign in to MNdex', consentBody(details, consent.handle, notice), PRIVATE);
  return withHeaders(page, [...headers, consent.headers]);
}

const failedPage = (message: string) =>
  htmlPage(400, 'Sign-in failed', `<p>${escapeHtml(message)}</p>\n<p>Start again from your app.</p>`, PRIVATE);

const redirect = (headers: Headers) => new Response(null, { status: 302, headers });

// The consent handle is checked (and used up) before the key, so a forged cross-site POST, which lacks the
// browser-bound cookie, is refused before any key lookup.
async function decide(request: Request, env: Env, oauth: OAuthHelpers): Promise<Response> {
  const field = await formFields(request);
  const handle = field('handle') ?? '';
  if (field('decision') !== 'approve') return redirect((await oauth.denyConsent(request, handle)).headers);
  const approved = await oauth.approveConsent(request, handle, { scope: [OAUTH_SCOPE] });
  const key = field('key')?.trim() ?? '';
  if (key === '') return consentPage(oauth, approved.request, 400, 'Paste your MNdex API key.', [approved.headers]);
  const customer = await customerForKey(env.DB, key);
  if (customer === null) {
    return consentPage(oauth, approved.request, 403, 'No active API key matches. Check the key and try again.', [approved.headers]);
  }
  const props: OAuthProps = { customerId: customer.id, signedInAt: Math.floor(Date.now() / 1000) };
  const { redirectTo } = await oauth.completeAuthorization({
    request: approved.request,
    userId: String(customer.id),
    metadata: {},
    scope: approved.request.scope,
    props,
  });
  approved.headers.set('Location', redirectTo);
  return redirect(approved.headers);
}

export async function handleAuthorize(request: Request, env: Env, oauth: OAuthHelpers): Promise<Response> {
  try {
    if (request.method === 'GET') return await consentPage(oauth, await oauth.parseAuthRequest(request), 200, '');
    if (request.method === 'POST') return await decide(request, env, oauth);
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, POST' } });
  } catch (error) {
    if (error instanceof AuthorizationError && error.redirectTo !== undefined) return Response.redirect(error.redirectTo, 302);
    if (error instanceof AuthorizationError) return failedPage(error.description);
    if (error instanceof CimdFetchError) {
      console.error(`[mndex] oauth client metadata failed: ${error.metadataUrl}: ${error.detail}`);
      return failedPage('This app could not be verified.');
    }
    throw error;
  }
}
