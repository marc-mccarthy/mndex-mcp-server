import { type OAuthHelpers, OAuthProvider, type OAuthResourceContext } from '@cloudflare/workers-oauth-provider';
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

export const isOAuthPath = (pathname: string) => pathname.startsWith('/oauth/') || pathname.startsWith('/.well-known/oauth-');

// The customer's keys were all revoked or the account is gone: the same challenge as a bad token, so the client signs in again.
function refused(url: URL): Response {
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
        const { props } = ctx as OAuthResourceContext<OAuthProps>;
        const caller = await callerForCustomer(env.DB, props.customerId);
        return caller === null ? refused(new URL(request.url)) : serve(request, env, caller);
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
