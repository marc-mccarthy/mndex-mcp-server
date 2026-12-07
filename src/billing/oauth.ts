import {
  GrantType,
  type OAuthHelpers,
  OAuthProvider,
  type OAuthResourceAuth,
  type OAuthResourceContext,
  type TokenExchangeCallbackOptions,
} from '@cloudflare/workers-oauth-provider';
import type { Env } from '../env.js';
import { AUTHORIZE_PATH, handleAuthorize, OAUTH_SCOPE, type OAuthProps } from './authorize.js';
import { type Caller, callerForCustomer } from './metering.js';

export const OAUTH_MCP_PATH = '/oauth/mcp';

export type ServeMcp = (request: Request, env: Env, caller: Caller) => Promise<Response>;

type OAuthEnv = Env & { OAUTH_PROVIDER: OAuthHelpers };

// The library accepts http only on these hosts (wrangler dev); anything else must be https.
const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/;

// The library fetches Client ID Metadata Documents only under this flag (its SSRF guard); without it, turning CIMD on
// would make every URL client id a 500 instead of an unknown client.
const strictlyPublicFetch = () => typeof Cloudflare !== 'undefined' && Cloudflare.compatibilityFlags.global_fetch_strictly_public === true;

const DAY_SECONDS = 86_400;
// A sign-in stays good while used at least once every 30 days, and for a year at most.
export const REFRESH_IDLE_SECONDS = 30 * DAY_SECONDS;
export const SIGN_IN_MAX_SECONDS = 365 * DAY_SECONDS;
// The library has no absolute refresh-token lifetime, so each refresh gets what is left of the year, up to the idle
// lifetime. The grant then never outlives the year, and the library refuses a refresh in a grant's last 60 seconds, so
// what is left is always at least the 60 seconds it requires of a lifetime.
export const refreshLifetime = (signedInAt: number, now: number) => Math.min(REFRESH_IDLE_SECONDS, signedInAt + SIGN_IN_MAX_SECONDS - now);

function capRefresh({ grantType, props }: TokenExchangeCallbackOptions<OAuthEnv>) {
  if (grantType !== GrantType.REFRESH_TOKEN) return;
  return { refreshTokenIdleTTL: refreshLifetime((props as OAuthProps).signedInAt, Math.floor(Date.now() / 1000)) };
}

export const isOAuthPath = (pathname: string) => pathname.startsWith('/oauth/') || pathname.startsWith('/.well-known/oauth-');

// The customer's keys were all revoked or the account is gone. The grant is revoked too, so the client's refresh fails
// and it goes straight to sign-in; the challenge is the same as for a bad token.
async function refuse(request: Request, oauth: OAuthHelpers, auth: OAuthResourceAuth): Promise<Response> {
  const token = await oauth.unwrapToken(auth.token);
  if (token !== null) await oauth.revokeGrant(token.grantId, token.userId);
  const url = new URL(request.url);
  const metadata = `${url.origin}/.well-known/oauth-protected-resource${OAUTH_MCP_PATH}`;
  return Response.json(
    { error: 'invalid_token', error_description: 'The MNdex account has no active API key' },
    {
      status: 401,
      headers: {
        'Cache-Control': 'no-store',
        'WWW-Authenticate': `Bearer realm="OAuth", resource_metadata="${metadata}", error="invalid_token", scope="${OAUTH_SCOPE}"`,
      },
    },
  );
}

// The resource is fixed when the provider is built, so it is built per request from that request's origin.
function oauthProvider(origin: string, serve: ServeMcp): OAuthProvider<OAuthEnv> {
  return new OAuthProvider<OAuthEnv>({
    apiRoute: OAUTH_MCP_PATH,
    apiHandler: {
      fetch: async (request, env, ctx) => {
        // Every grant is exactly [OAUTH_SCOPE], and the token endpoint refuses to narrow it to none, so props alone decide.
        const { props, auth } = ctx as OAuthResourceContext<OAuthProps>;
        const caller = await callerForCustomer(env.DB, props.customerId);
        return caller === null ? refuse(request, env.OAUTH_PROVIDER, auth) : serve(request, env, caller);
      },
    },
    defaultHandler: {
      fetch: (request, env) =>
        new URL(request.url).pathname === AUTHORIZE_PATH
          ? handleAuthorize(request, env, env.OAUTH_PROVIDER)
          : new Response('Not found', { status: 404 }),
    },
    authorizeEndpoint: AUTHORIZE_PATH,
    tokenEndpoint: '/oauth/token',
    clientRegistrationEndpoint: '/oauth/register',
    refreshTokenTTL: REFRESH_IDLE_SECONDS,
    refreshTokenIdleTTL: REFRESH_IDLE_SECONDS,
    tokenExchangeCallback: capRefresh,
    scopesSupported: [OAUTH_SCOPE],
    requiredScopes: [OAUTH_SCOPE],
    resourceMetadata: { resource: `${origin}${OAUTH_MCP_PATH}`, resource_name: 'MNdex' },
    clientIdMetadataDocumentEnabled: strictlyPublicFetch(),
  });
}

export function handleOAuth(request: Request, env: Env, ctx: ExecutionContext, serve: ServeMcp): Promise<Response> | Response {
  const url = new URL(request.url);
  if (url.protocol !== 'https:' && !LOOPBACK.test(url.hostname)) {
    return Response.json({ error: 'invalid_request', error_description: 'OAuth needs https' }, { status: 400 });
  }
  // A copy: the provider stores its helpers on env as OAUTH_PROVIDER, and they hold this request's resource.
  return oauthProvider(url.origin, serve).fetch(request, { ...env } as OAuthEnv, ctx);
}
