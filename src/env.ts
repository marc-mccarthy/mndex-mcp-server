export interface Env {
  DB: D1Database;
  SOURCE_REQUEST_DELAY_MS: string;
  SOURCE_USER_AGENT: string;
  STRIPE_SECRET_KEY: string;
  STRIPE_WEBHOOK_SECRET: string;
}
