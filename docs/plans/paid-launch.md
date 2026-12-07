# Paid Launch

Created: 2026-12-07 · Last updated: 2026-12-07

MNdex charges from day one with no upfront cost: every data source is free, hosting is the existing $5
Cloudflare Workers plan, and Stripe takes only a per-payment fee. The discovery run builds this phase right
after Part 1 (`docs/discovery-prompt.md`, PAID LAUNCH). These are the owner's decisions; build to them and log a
`DECISION:` for anything they leave open.

## Plans

| Plan | Price | Tool calls per day | Watch items | API keys |
| --- | --- | --- | --- | --- |
| Free | $0 | 25 | 0 | 1 |
| Pro | $29 a month | 2,000 | 250 | 1 |
| Business | $99 a month | 20,000 | 2,500 | 5 |

- Free gets every read tool, so people can see the value. Watchlists and alerts are paid only.
- The prices are a first guess to test with real buyers, kept in one place (`src/billing/plans.ts`) so they
  change in one edit.
- Over the daily limit, a tool returns a clear error naming the limit, the reset time (midnight UTC) and the
  upgrade link. Never a silent empty result.

## Who buys and why

- Pro: general contractors and subcontractors (license status of subs, new bids, permits), property managers,
  home inspectors, small insurance agencies.
- Business: lenders, insurers, title companies and suppliers who check many contractors or properties.
- The selling feature is alerts: a license that lapses, changes or is disciplined; a new bid or permit that
  matches a saved search; a watched parcel that sells or gets a permit.

## Accounts and keys

- An API key identifies each customer. Keys are random (32 bytes, `mndex_` prefix), shown once, and stored only
  as a SHA-256 hash in D1 (`customers`, `api_keys`).
- Clients send the key as `Authorization: Bearer <key>`. claude.ai custom connectors cannot send headers
  without OAuth, so `/mcp/k/<key>` also works; it is the connector URL a customer pastes into claude.ai.
- Free signup: `/signup` takes an email and shows a Free key on the page. Limit signups per IP per day. No email
  is sent, so there is no email cost.
- OAuth (needed for the claude.ai directory listing) needs a package; it is a later step, logged as `NEEDS-HUMAN`.

## Billing

- Stripe, with no SDK (plain `fetch` to the Stripe API and Web Crypto for webhook signatures). A Stripe account
  is free; Stripe keeps a fee per payment only.
- Checkout uses Stripe Payment Links, one per paid plan, carrying the customer id (`customers.id`) as
  `client_reference_id`, so a Free customer upgrades without a new key.
- `/stripe/webhook` verifies the `Stripe-Signature` header (HMAC-SHA256 over `t.payload`, 5-minute tolerance)
  and handles `checkout.session.completed`, `customer.subscription.updated` and
  `customer.subscription.deleted`: set the plan, or drop back to Free when a subscription ends or fails.
  Each event re-reads the subscription from Stripe, since events can arrive out of order. The plan is the
  subscription price's lookup key (`pro` or `business`); `active`, `trialing` and `past_due` keep it, any other
  status is Free. Only a Free customer, or one with the same Stripe customer and subscription, changes: a
  stranger's checkout never relinks a paying account, and a replayed old checkout never undoes a newer one.
  Subscriptions are created only through the Payment Links: one made elsewhere (the billing portal) is ignored
  until the customer checks out.
- New paid customers without a key: the Payment Link's success URL is `/welcome?session_id={CHECKOUT_SESSION_ID}`,
  which reads the Checkout Session from Stripe, creates the customer's first key once, and shows it. A checkout
  with a `client_reference_id` upgrades that customer and never shows a key.
- Secrets: `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` as Worker secrets from 1Password; the Payment Link
  URLs as plain vars in `app.env`.

## Metering

- `usage` table: subject (`customer:<id>`, so a customer's keys share one limit, or a hashed IP for calls without a
  key), UTC day, calls. Each tool call increments it in the same request; over the limit, the call is refused
  before any query runs.
- `mndex_status` stays free and unmetered.

## Alerts

- Tools: `mndex_watch_add`, `mndex_watch_list`, `mndex_watch_remove` (license number, contractor name, parcel
  PIN, or a saved bid or permit search by keyword, county or city) and `mndex_alerts` (everything that changed for
  the customer's watch items since they last asked, from `changed_at` and `first_seen_at`).
- Optional webhook: a customer can set one HTTPS URL; after each ingest tick that changes a watched record, the
  Worker POSTs the new alerts there, signed with a per-customer secret. Outgoing fetches cost nothing.
- Built: `mndex_alert_webhook` sets or clears the URL and returns a new secret once; the `MNdex-Signature` header is
  `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`. Alerts end at the last finished tick (`ingest_ticks`), and
  each watch item has its own pull and push cursors. An item lists at most 100 changes per window (`more: true` plus
  its `since` point the caller to the read tools for the rest). A tick pushes to at most 25 customers (picked at
  random) and 100 items each; a failed POST is retried next tick.
- Email alerts are a later step (email sending may cost money).

## Public pages

The Worker serves plain HTML, no framework:

- `/`: what MNdex is, the data sources and their as-of dates, the plans, and how to connect (claude.ai custom
  connector URL, Claude Code `claude mcp add`, Claude Desktop config).
- `/signup`, `/welcome`, `/terms`, `/privacy`.
- Terms say: data comes as-is from public sources and is not an official record; MNdex is not a consumer
  reporting agency, and customers may not use it to decide eligibility for employment, housing, credit or
  insurance (FCRA); name matches are possible matches only; each source's license and attribution apply.
- Privacy says what is stored (email, Stripe customer id, key hash, watch items, daily call counts) and that
  conversations with the customer's AI assistant never reach MNdex.
- Built: `src/pages/public.ts` and `src/billing/signup.ts`. `/signup` allows 3 signups per hashed IP per day and
  shows the new key with Subscribe links carrying its `client_reference_id`; the links on `/` start a new account,
  whose key `/welcome` shows. Empty Payment Link vars show "Checkout opens soon".

## Local testing

- `pnpm local:smoke` runs the whole Worker locally with no Cloudflare account and no 1Password: it builds a
  local-only Wrangler config, applies `migrations/` to a local D1 (`--local`), starts `wrangler dev --local`,
  triggers one ingest tick through `/cdn-cgi/local/scheduled`, then calls the MCP tools with a test key
  (list tools, a free call, a call over the limit, a watch and its alert) and checks each answer. It never uses
  `--remote` and never deploys.
- Built: `scripts/local-smoke.mjs`. The seed makes every source never due (the tick fetches nothing), adds a Pro and
  a Free key (the Free one over its daily limit) and a permit stamped between the watch item and the tick.
- Stripe is tested with recorded webhook payloads signed by a test secret, never the live API.

## Launch checklist (owner)

1. Create the Stripe account, the Pro and Business products (each monthly price with lookup key `pro` or
   `business`), and their Payment Links (success URL `https://<host>/welcome?session_id={CHECKOUT_SESSION_ID}`);
   put the secret key, webhook secret and link URLs in 1Password and `app.env`, and set the two secrets on the
   Worker with `pnpm exec wrangler secret put STRIPE_SECRET_KEY --name <WORKER_NAME>` and the same for
   `STRIPE_WEBHOOK_SECRET`.
2. Fill `SOURCE_USER_AGENT` in 1Password.
3. Apply `migrations/` to the remote D1 database, then `pnpm worker:deploy`.
4. Add the Stripe webhook endpoint (`https://<host>/stripe/webhook`) in the Stripe dashboard.
5. Run `pnpm local:smoke` once more, then send the connector link to the first prospects.
