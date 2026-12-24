# Billing and Alerts

Created: 2026-12-07 · Last updated: 2026-12-10

How MNdex charges, meters and alerts. The plans and prices are in `README.md` (Use), and live in one place in code:
`src/billing/plans.ts`. MNdex has no upfront cost: every data source is free, hosting is the $5 Cloudflare Workers
plan, and Stripe keeps only a fee per payment.

## Who buys and why

- Pro: general contractors and subcontractors (license status of subs, new bids, permits), property managers,
  home inspectors, small insurance agencies.
- Business: lenders, insurers, title companies and suppliers who check many contractors or properties.
- The selling feature is alerts: a license that lapses, changes or is disciplined; a new bid or permit that
  matches a saved search; a watched parcel that sells or gets a permit.
- Free gets every read tool, so people can see the value. Watchlists and alerts are paid only. The prices are a
  first guess to test with real buyers.

## Accounts and keys

- An API key identifies each customer. Keys are random (32 bytes, `mndex_` prefix), shown once, and stored only
  as a SHA-256 hash in D1 (`customers`, `api_keys`).
- Clients send the key as `Authorization: Bearer <key>`, or put it in the path: `/mcp/k/<key>`.
- claude.ai (and its connector directory) signs in with OAuth at `/oauth/mcp`. A request there without a token gets a
  401 pointing at `/.well-known/oauth-protected-resource/oauth/mcp`; the client registers (`/oauth/register`, or a
  Client ID Metadata Document) and opens `/oauth/authorize`. That page shows the client's name, its verified domain
  for a metadata-document client, the scope (`mndex`) and the host the access goes to, and asks for an API key in a
  POST form bound to the browser by a one-time handle and cookie. A good key completes the grant for that key's
  customer; a bad one shows the form again and grants nothing. Each `/oauth/mcp` call reads the customer from the
  token and resolves the plan like a key, so limits, watchlists and alerts are the same; once the customer has no
  active key, the call is refused and its grant revoked, so the client's next refresh fails and it signs in again.
  Access tokens last an hour. A refresh token lasts 30 days, and each refresh moves that 30 days out, but never past a
  year after sign-in. Everything lives in the `OAUTH_KV` namespace. Client ID Metadata Documents work because
  `COMPATIBILITY_FLAGS` includes `global_fetch_strictly_public` (locally and in the `MNdex MCP Server Prod` item); clients can also
  sign in through `/oauth/register`.
- `/signup` takes an email and shows a Free key on the page, at most 3 signups per hashed IP per UTC day. No email
  is sent, so ownership of the email is not checked.

## Stripe

- No SDK: plain `fetch` to the Stripe API and Web Crypto for webhook signatures (`src/billing/stripe.ts`).
- Checkout uses Stripe Payment Links, one per paid plan (`PRO_PAYMENT_LINK`, `BUSINESS_PAYMENT_LINK` in
  `app.prod.env`). The pages that show a Free customer's links (the signup key page and `/billing`) add the customer's
  `upgrade_token` as `client_reference_id`, so that customer upgrades without a new key; the links on `/` start a new
  account. While the vars are empty, the pages say "Checkout opens soon". Subscribe links are shown only to anonymous
  visitors and Free customers: a paying customer who checked out again would start a second subscription.
- `upgrade_token` is 32 random bytes in base64url, unique, made with the customer (migration `0014` gave customers
  that already existed the same 32 random bytes as hex). It is not the customer id, so nobody can guess another
  account's reference.
- `/billing` (a form on `/` too) takes a pasted API key in a POST body, never a URL. A paying customer is sent (303) to
  a Stripe Customer Portal session (`POST /v1/billing_portal/sessions` with the Stripe customer and the site root as
  `return_url`), where they switch between Pro and Business or cancel; a Free customer gets the Subscribe links for
  their key. An unknown or revoked key is a 403.
- `/stripe/webhook` verifies `Stripe-Signature` (HMAC-SHA256 over `t.payload`, 5-minute tolerance) and handles
  `checkout.session.completed`, `customer.subscription.updated` and `customer.subscription.deleted`. Each event
  re-reads the subscription from Stripe, since events can arrive out of order. The plan is the subscription
  price's lookup key (`pro` or `business`); `active`, `trialing` and `past_due` keep it, any other status is Free.
  Only a Free customer, or one with the same Stripe customer and subscription, changes: a stranger's checkout
  never relinks a paying account, and a replayed old checkout never undoes a newer one. A plan switch in the portal
  keeps the subscription, so `customer.subscription.updated` moves the plan.
- A business-rule conflict never answers 5xx, since Stripe would retry it for days: a checkout for a customer who
  already pays through another subscription, a `client_reference_id` that matches no customer, or a subscription
  event no customer matches answers 200 with `{"received":true,"ignored":"<reason>"}` and logs one `console.error`
  line with the event id and the reason. The conflicting checkout may have charged the customer twice: the owner
  finds it by the event id and refunds or cancels it in Stripe. A bad signature stays a 400, and a Stripe API failure
  stays a 5xx, so Stripe retries.
- The Payment Link success URL is `/welcome?session_id={CHECKOUT_SESSION_ID}`. It reads the Checkout Session. For a
  new account, GET and HEAD only show a "Show my API key" button that POSTs the same URL; the POST creates the
  customer's first key once and shows it, so link previews create nothing. A checkout with a `client_reference_id`
  never shows a key, and one that conflicts shows a page saying the account already has a plan and pointing to
  `/billing`.
- `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` are Worker secrets. Tests use recorded payloads signed by a test
  secret and never call Stripe.

## Metering

- `usage` holds one row per subject and UTC day: `customer:<id>` (a customer's keys share one limit), a hashed IP
  for calls without a key, or `signup:<hash>` for signups. The IP is `CF-Connecting-IP`, which Cloudflare sets; an
  IPv6 address counts by its /64, since one subscriber holds the whole /64. The hash is an unsalted SHA-256, so it
  can be reversed by trying every address; each ingest tick deletes rows older than 2 days. Each tool call counts in one statement
  that only rises while under the limit, so concurrent calls cannot overshoot it.
- Over the limit, the call is refused before any query runs, with an error naming the limit, the reset time
  (midnight UTC) and the upgrade link. `mndex_status` is never counted.

## Alerts

- Watch items (`watch_items`): a DLI license number, a contractor name, a parcel by statewide PIN, or a saved bid
  or permit search by words, county or city. `src/billing/alerts.ts` has one SQL query per kind. A contractor name
  matches whole names or their first words, and a search's city matches however St., St or Saint is written, as in the
  read tools.
- Ingestion stamps every row with its tick's start but commits over up to about 12 minutes, so alerts end at
  `ingest_ticks.finished_tick_at`, the start of the last finished tick.
- Each item has three cursors: `checked_at` for `mndex_alerts` (pull), `pushed_at` for the webhook (push) and
  `emailed_at` for email, so one never uses up another's alerts. An item lists at most 100 changes per window, newest first; with `more: true`
  its `since` points the caller to the read tools for the rest.
- `mndex_alerts` checks 25 items a call (up to 50), least recently checked first, and reports `items_pending` and
  `items_waiting` (items already checked up to the last finished tick, or added after it, which wait for the next one).
- `mndex_alert_webhook` sets or clears one HTTPS URL and returns a new `whsec_` secret once. The host must be a
  public domain name: IP literals, `localhost`, single-label names and `.localhost`, `.local` or `.internal` names
  are refused. After each tick,
  `pushAlerts` POSTs new alerts to at most 25 customers (picked at random, so failing webhooks cannot hold every
  slot), 100 items each, with `MNdex-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`. A failed
  POST (non-2xx, redirect or 10-second timeout) is logged and retried next tick. No POST starts if its timeout could
  end past 14.5 minutes into the tick (`ALERTS_STOP_MS` in `src/ingest/scheduler.ts`, inside the 15-minute wall
  limit); those customers wait for the next tick, as do emails that could end past it (10 seconds allowed each).
- `mndex_alert_email` sets or clears one plain address (at most 254 characters) in `customers.alert_email`; setting
  one needs a paid plan. Email is off unless the Worker has the `EMAIL` `send_email` binding and a non-empty
  `EMAIL_FROM`, which `scripts/wrangler.mjs` adds only when `EMAIL_FROM` in `app.prod.env` is set; while it is off the
  tool still saves the address and says delivery is not switched on yet. After each tick, after `pushAlerts`,
  `emailAlerts` (`src/billing/alert-email.ts`) emails at most 4 customers (picked at random) one digest each, 100
  items each, through Cloudflare Email Service: subject `MNdex: <n> new alerts`, plain text and escaped HTML, each
  change with its source name, link and as-of date, and a footer saying to call `mndex_alert_email` with no email to
  stop. A customer gets at most one digest per 24 hours (`customers.alert_emailed_at`, the last send). Items with no
  new alerts move their cursor without an email. The cursors move only after a successful send; a failed send is
  logged without the address and retried next tick. A send that has not finished after 10 seconds is given up (the
  binding takes no abort signal): it may still arrive, so `alert_emailed_at` is set and the customer waits the day,
  while the items keep their cursors, so the next digest repeats those changes rather than lose them. 4 a tick keeps the tick inside its D1 query limit and the email
  count at most 96 a day, inside the 3,000 a month included.

## Public pages

Plain HTML from the Worker (`src/pages/public.ts`, `src/billing/signup.ts`, `src/billing/welcome.ts`,
`src/billing/portal.ts`):

- `/`: what MNdex is, the plans, every source with its as-of date, and how to connect from claude.ai, Claude
  Code and Claude Desktop.
- `/terms`: data comes as-is from public sources and is not an official record; MNdex is not a consumer reporting
  agency, and customers may not use it to decide eligibility for employment, housing, credit or insurance (FCRA);
  name matches are possible matches only; each source's license and attribution apply.
- `/privacy`: what is stored (email, Stripe customer id, key hash, watch items, the alert email address only when
  the customer sets one and used only for alert digests, daily call counts under an unsalted hash of the IP, deleted
  after 2 days), and that conversations with the customer's AI assistant never reach MNdex.
- `/billing`: see Stripe above.
- Every HTML page sends `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY`.

## Local testing

`pnpm local:smoke` (`scripts/local-smoke.mjs`) runs the whole Worker locally with no Cloudflare account and no
1Password, and never uses `--remote` or deploys. It seeds a local D1 so every source is never due (the tick fetches
nothing), adds a Pro and a Free key (the Free one over its daily limit) and a permit stamped between the watch item
and the tick, then checks the home page, a bad key, the `/oauth/mcp` metadata, its 401 challenge and a client
registration, Client ID Metadata Document support and an unreachable metadata document, the tool list, a Free call, a call over the limit, and a watch
item and its alert.

## Launch steps (owner)

Cloudflare, 1Password and GitHub are already set up (2026-12-07): the `mndex-mcp-server` D1 and OAuth KV, the
`MNdex MCP Server Prod` item with every `app.prod.env` field, the "MNdex MCP Server" service account and its GitHub secret, and the
`MCP_URL` variable. `SOURCE_USER_AGENT` names MNdex and its home page, not a personal contact.

1. Create the Stripe account, the Pro and Business products (each monthly price with lookup key `pro` or
   `business`), and their Payment Links (success URL
   `https://mndex-mcp-server.mccorlabs.com/welcome?session_id={CHECKOUT_SESSION_ID}`). Put the secret
   key and webhook secret in the `MNdex MCP Server Prod` item's `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` fields and the link
   URLs in `app.prod.env`; each deploy uploads the two secrets.
2. Push to `main`: CI applies `migrations/` to the remote D1, deploys, and runs `pnpm prod:smoke`. (`pnpm
   worker:deploy` does the same from your Mac.)
3. In Stripe's Customer Portal settings, allow switching between the Pro and Business prices and cancelling, and
   save the default configuration (`/billing` fails until one exists).
4. Add the Stripe webhook endpoint `https://mndex-mcp-server.mccorlabs.com/stripe/webhook`
   (Developers → Webhooks) for `checkout.session.completed`, `customer.subscription.updated` and
   `customer.subscription.deleted`.
5. To switch on email alerts, onboard a domain in Cloudflare Email Service and set `EMAIL_FROM` in `app.prod.env` (for
   example `alerts@<domain>`), then deploy.
6. Send the connector link to the first prospects.
