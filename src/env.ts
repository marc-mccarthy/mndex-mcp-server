export interface Env {
  DB: D1Database;
  // OAuth clients, grants and tokens for /oauth/mcp (@cloudflare/workers-oauth-provider).
  OAUTH_KV: KVNamespace;
  SOURCE_REQUEST_DELAY_MS: string;
  SOURCE_USER_AGENT: string;
  // "off" in local:prod and local:serve: a scheduled tick then loads nothing, even through /cdn-cgi/local/scheduled.
  MNDEX_INGEST?: string;
  // Stripe Payment Link URLs; empty until the owner creates them.
  PRO_PAYMENT_LINK: string;
  BUSINESS_PAYMENT_LINK: string;
  STRIPE_SECRET_KEY: string;
  STRIPE_WEBHOOK_SECRET: string;
  // Email alerts stay off unless both are set: the send_email binding and the sender address.
  EMAIL?: SendEmail;
  EMAIL_FROM?: string;
}
