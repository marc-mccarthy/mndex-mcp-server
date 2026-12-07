export interface Env {
  DB: D1Database;
  // OAuth clients, grants and tokens for /oauth/mcp (@cloudflare/workers-oauth-provider).
  OAUTH_KV: KVNamespace;
  SOURCE_REQUEST_DELAY_MS: string;
  SOURCE_USER_AGENT: string;
  // Stripe Payment Link URLs; empty until the owner creates them.
  PRO_PAYMENT_LINK: string;
  BUSINESS_PAYMENT_LINK: string;
  STRIPE_SECRET_KEY: string;
  STRIPE_WEBHOOK_SECRET: string;
}
