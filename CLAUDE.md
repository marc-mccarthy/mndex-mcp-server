# MNdex

Created: 2026-12-06 · Last updated: 2026-12-15

Minnesota public records MCP server. A Cloudflare Worker serves MCP over Streamable HTTP at `/mcp`
and reads a D1 database of ingested public records. `AGENTS.md` is a symlink to this file.

## Stack

- TypeScript on Cloudflare Workers; `@modelcontextprotocol/server` (`createMcpHandler`, `McpServer`).
- D1 bound as `DB`. `docs/schema/normalized.md` defines the tables; `migrations/` creates them.
- `@cloudflare/workers-oauth-provider` (`OAuthProvider`, combined mode) for `/oauth/*`, storing in the KV namespace bound
  as `OAUTH_KV`.
- pnpm, Node 26 (`.node-version`), Biome (`biome.json`), vitest with v8 coverage, wrangler. No build step: wrangler bundles
  `src/worker.ts` on deploy.
- Version: bump `package.json` and `src/version.ts` together by hand (`tests/version-sync.test.ts` checks they match).

## Layout

- `src/worker.ts`: the Worker entry; `/oauth/*` and `/.well-known/oauth-*` go to `src/billing/oauth.ts`; `/mcp` and
  `/mcp/k/<key>` resolve the caller and go to a per-request MCP
  handler with that caller's `Access` (caller, meter, upgrade link), `/stripe/webhook`, `/welcome`, `/signup` and `/billing` go to
  `src/billing/`, `/`, `/terms` and `/privacy` to `src/pages/public.ts`, any other path is 404, and the Cron Trigger (`CRON_SCHEDULE`: hourly live, daily on dev) hands the tick to the `IngestRunner` Durable Object
  (`src/ingest/runner.ts`, binding `INGEST_RUNNER`) in the `us` jurisdiction, by RPC, so the ingest runs only in US data
  centers with a 5-minute CPU limit (`limits.cpu_ms`); it skips a tick while the last one still runs, and the local
  configs set `INGEST_JURISDICTION=none` because workerd has no jurisdictions.
- `src/server.ts`: `createMndexServer(env, access)` registers the tools: `mndex_status`, which also reports when the
  last hourly load finished (`last_load_at`) and each source's `ingest_state` (last success, whether a pass is in progress, next due, last error, records skipped and the first reason), `mndex_new_bids`, `mndex_search_bids`,
  `mndex_license_changes`, `mndex_contractor_profile`, `mndex_property_profile`, `mndex_new_permits`,
  `mndex_lookup_license`, `mndex_contract_awards_for`, `mndex_person_records`, `mndex_inspection_history`,
  `mndex_business_profile`, `mndex_state_contracts`, `mndex_new_business_licenses`, `mndex_search_business_licenses`, `mndex_vendor_payments`, `mndex_environmental_sites`, `mndex_rental_licenses`, `mndex_upcoming_meetings`, `mndex_bill_hearings`, `mndex_road_conditions`, `mndex_road_construction`, `mndex_school_info`, `mndex_transit_departures` and `mndex_impaired_waters` (live), and the account tools `mndex_watch_add`, `mndex_watch_list`, `mndex_watch_remove`, `mndex_alerts`, `mndex_alert_webhook` and `mndex_alert_email`
  (`src/tools/watch.ts`, `src/tools/alerts.ts`).
- `src/tools/`: one `<name>.ts` handler per tool (input as JSON Schema through `fromJsonSchema`, paging with
  `next_cursor`); `bids.ts` holds the bid filters and row shape both bid tools share; `permits.ts` holds the
  permit row shape and its contacts lookup; `licenses.ts` holds the license row shape and fields; `business-licenses.ts`
  holds the business license row shape, its contacts lookup and the type words filter (`addTypeWords`: "on-sale" finds "On Sale"); `meetings.ts` holds the meeting row shape, its bills
  lookup and the `(meeting_date, id)` paging both meeting tools share; `result.ts`
  builds results and errors (`failureResult` logs a failure and shows the caller only a `ToolError`'s message, else a
  generic database message, so D1 and SQL text never reach callers) and holds the `Query` filter builder, `dollars`, the whole-words name match
  (`wordPrefix`, `startsWithWords`), the date check every date input goes through (`dateError`: 2026-13-01 is refused)
  and the city and county match (`samePlace`: `placeSql` is `normalizePlace` in SQL, so "St. Cloud" in a stored
  column matches "Saint Cloud"); `sources.ts` names each ingested source and its link (`sourceRef`), and every source in `SOURCES`
  must have an entry; live sources, queried at call time, go in `LIVE_SOURCE_INFO` instead. `TABLE_SOURCES` lists the
  sources that fill each table (every ingested source is in one), and `sourceStatus` gives an answer, or a profile's
  empty sections, with no records a `source_status` naming each of its sources that never finished a load, is mid-pass
  (`in_pass`) or last failed, from `ingest_state`. `live.ts` holds the live
  tools' fetch (`fetchLiveJson`: User-Agent, 20-second timeout, a clear error when the source fails), their
  `live_cache` answers (`cachedAnswer`), the point-and-radius and paging inputs, distance, route and words matching
  and offset paging (`livePage`). Tool tests share `tests/bid-rows.ts` (seeded opportunities, an MCP client call
  with optional extra env, a failing database); live tool tests share `tests/live.ts` (a mocked `fetch`).
- `src/billing/`: paid plans. `plans.ts` holds each plan's price and limits (`PLANS`, `planFor`); `keys.ts` creates
  customers, each with a random `upgrade_token`, and API keys (`mndex_` plus 32 random bytes, stored only as a
  SHA-256 hash, within the plan's key limit);
  `metering.ts` finds the caller (a `Bearer` key, a `/mcp/k/<key>` path key, or no key: Free per hashed IP; a bad key
  is a 401) and counts each tool call in `usage`, refusing it over the daily limit. `createMndexServer(env, access)`
  meters every tool but `mndex_status`. `alerts.ts` holds the watch kinds and one SQL query per kind for a watch
  item's changes in a window that ends at `ingest_ticks.finished_tick_at` (the start of the last finished tick,
  since ingestion stamps rows with its tick's start but commits over minutes); `alert-webhook.ts` (`pushAlerts`,
  run after each tick) POSTs paid customers' new alerts to their webhook, signed like Stripe (`MNdex-Signature`);
  `alert-email.ts` (`emailAlerts`, run after `pushAlerts`) emails paid customers who set `alert_email` one digest
  (`alertDigest`) at most once per 24 hours through the `EMAIL` binding.
  Each watch item keeps its own cursors: `checked_at` for `mndex_alerts`, `pushed_at` for the webhook, `emailed_at` for email. `stripe.ts` checks webhook signatures, calls Stripe with plain `fetch`
  (`stripeGet`, `stripePost`) and sets a customer's plan from the subscription price's `lookup_key` (`pro`,
  `business`), always re-reading the subscription because Stripe events can arrive out of order; a checkout that
  cannot apply throws `BillingConflict`, which the webhook acknowledges and logs; `welcome.ts` serves `/welcome`,
  which on POST only shows a new paid customer's first key once (`createFirstApiKey`, `keyPage`); `portal.ts` serves
  `/billing`, which takes a pasted key and sends a paying customer to the Stripe billing portal or shows a Free one
  Subscribe links; `signup.ts` serves `/signup`, which
  creates a Free customer and shows its key once, at most `SIGNUPS_PER_IP_PER_DAY` per hashed IP (counted in `usage`
  as `signup:<hash>` through `countUnderDailyLimit`). `oauth.ts` builds an `OAuthProvider` per request for that
  request's origin (resource `<origin>/oauth/mcp`; token `/oauth/token`, registration `/oauth/register`, scope
  `mndex`, CIMD only under `global_fetch_strictly_public`) and serves `/oauth/mcp` as the customer the token's props
  name (`callerForCustomer`: once the customer has no active key, the call is refused and the grant revoked); a refresh
  slides the grant 30 days out but never past a year after sign-in (`refreshLifetime`, from `props.signedInAt`);
  `authorize.ts` serves `/oauth/authorize`, the
  consent page that takes a pasted API key (`customerForKey`) and completes the grant with `userId` and
  `props.customerId` set to the customer id and `props.signedInAt` to now. OAuth tests share `tests/oauth-flow.ts` (register, consent, token) and
  `tests/kv.ts` (an in-memory KV); `vitest.config.ts` aliases `cloudflare:workers` to `tests/cloudflare-workers.ts`.
- `src/pages/html.ts`: `htmlPage` (which forbids framing on every page), `escapeHtml`, `formFields` and `formField` for the
  Worker's plain HTML pages and forms. `public.ts`: the home page (sources and their as-of dates from `ingest_state`,
  how to connect, the `/billing` form `BILLING_FORM`), `/terms`, `/privacy`, and `plansTable`, whose Subscribe links
  are the Payment Links (`PRO_PAYMENT_LINK`, `BUSINESS_PAYMENT_LINK`) with a Free customer's `upgrade_token` as
  `client_reference_id` when known; it is never shown to a paying customer.
- `src/env.ts`: the Worker bindings, vars and secrets. `src/version.ts`: name and version.
- `src/ingest/`: nightly ingestion. `scheduler.ts` (`runIngest`, the `SOURCES` list) runs each due source, oldest
  first, sources not mid-pass before unfinished loads (a paused load saves the tick's start as its due time, so loads
  take turns), within a 10-minute, 850-query tick (D1 allows 1,000 per invocation; the rest covers the alert steps' uncounted
  queries and the late retries below) (after deleting expired `live_cache` rows and `usage` counts older than 2 days) and
  saves its cursor, `rows_skipped` and `last_warning` in `ingest_state` (a failing source waits 6 hours, or its own
  interval if shorter, before the next try; each source is claimed with that wait before it runs, so a crash or a
  failed save also backs it off), then marks the tick finished and
  runs `pushAlerts`, `emailAlerts` (neither starts a send that could end past 14.5 minutes, `ALERTS_STOP_MS`) and
  `renormalizeStored` in the remaining query budget; while the backfill is
  unfinished (`renormalizePending`), the sources stop 2 minutes and 200 queries early (`BACKFILL_RESERVE`), which
  `renormalizeStored` gets back, plus at least one page (`BACKFILL_PAGE`) when a source or an alert step ran long, unless the tick is already 13
  minutes in (`LAST_BACKFILL_PAGE_MS`); a source whose result or error cannot be saved
  ends the tick's sources, and each of those last steps that fails is logged without stopping the next;
  `d1-retry.ts` (`retryingDb`) gives the tick a D1 whose statements and batches retry `D1 DB is overloaded` after 10,
  20 and 40 seconds, each retry counted in the budget; past the deadline and budget, every query of the tick but the alert steps'
  (which keep the budget's limits) may still start a retry up to 12 minutes in and 3 queries over (`SOURCE_RETRY`),
  so a source's last write lands and it pauses with its place, and saved results and errors and the tick's finish use
  a D1 that also retries up to 12 minutes, on 24 queries of their own (`STATE_RETRY`); `source.ts` is the source
  interface and budget (a loader calls `context.checkpoint(cursor)` wherever it could pause; a run that then fails
  saves the last checkpoint as an unfinished pass instead of losing its progress, unless more than half its records
  were skipped: `blaine-permits`, `rochester-permits`); `skips.ts` lets a loader skip and count a record, file or report it cannot read (a parser
  throws `BadRecord`; `readOne`, `readOneAsync` and `readEach` count it) while any other error still fails the source,
  and fails a listing, page or file, or a whole run, when more than half of its records cannot be read; `readOrRetry`
  leaves an unreadable report unloaded, so the next pass retries it, and keeps its key on the cursor's `skipped` list,
  so a repeat failure alone never fails a run; a source marked `retriesSkippedReports` (the Bloomington, Burnsville,
  Moorhead and Rochester permit loaders) saves that cursor even when its run fails for too many skips; `report-permits.ts` holds `notNewerThan`, which keeps
  the Bloomington, Moorhead and Rochester permit loaders from letting a report read late replace a newer one; `fetch.ts`
  adds the User-Agent, timeout, per-host delay, `cache: 'no-store'` (a Worker's fetch otherwise reads through
  Cloudflare's cache, which served Blaine's reused export URL stale) and one more try, at least 2 seconds later, after a dropped connection; `cookie-jar.ts` wraps it to keep session
  cookies across redirects and requests (PeopleSoft and SSO portals); `csv.ts` streams CSV (a `"` opens quotes only as a field's first character);
  `xlsx.ts` reads an xlsx's first sheet with no library (zip through `DecompressionStream`); `pdf.ts` reads the
  positioned text of a report PDF (FlateDecode, object streams, WinAnsi and ToUnicode fonts, simple fonts one byte
  per code; glyph widths split one string's table cells at em-wide gaps, give each string's width and advance the
  next string; each item has its font size; rotated pages are turned upright) and groups it into lines; `normalize.ts` holds
  `name_norm` (`normalizeName`), place names (`normalizePlace`), `address_norm` (`normalizeAddress`), dates and
  `content_hash`; `renormalize.ts` (`renormalizeStored`, run last in each tick) brings stored `*_norm` columns up to
  new rules in pages; loaders hash their `*_norm` columns, so a normalization change moves `changed_at` once on each
  row's next rewrite and should ship before customers have watch items, or with a plan for them; `counties.ts` holds Minnesota's 87 county FIPS codes (`countyFipsForAgency`); `parcel-layer.ts` reads any ArcGIS parcel layer in the GAC
  standard (`metrogis-parcels`, `open-parcels`); `civicplus-bids.ts` reads a CivicPlus Bids module (`bids.aspx`)
  with the site's crawl delay, its `Bid Number` row and QuestCDN id, each site's city and county, plus an optional per-site bid number and award
  parser (`washington-county-bids`, `maple-grove-bids`, `lakeville-bids`, `blaine-bids`, `st-cloud-bids`, `apple-valley-bids`);
  `energov-permits.ts` reads a Tyler EnerGov Self Service permit search, with each permit's detail and contacts, from
  a per-site host, tenant and county (`saint-paul-permits`, `shakopee-permits`, `cottage-grove-permits`);
  `accela-permits.ts` reads an Accela Citizen Access Building search (WebForms postbacks, one week at a time, with
  each record's detail page) from a per-site base URL, module and county (`maplewood-permits`, `roseville-permits`),
  and shares its search (`searchWindow`) and passes (`runAccelaPasses`) with `accela-licenses.ts`, which reads a
  Licenses module's grid into business_licenses, its project name column as a DBA or the licensee's name per
  site, with no opened date where a grid lacks the Date column (`maplewood-licenses`, `roseville-licenses`), plus a
  new or changed record's detail page where the site gives a `readDetail` (`rochester-licenses`: owner, managers,
  units);
  `energov-licenses.ts` reads a whole EnerGov license search with public contacts each run, page by page, and
  starts the pass over when it saw fewer licenses than the search lists (`shakopee-licenses`, `cottage-grove-licenses`). One `<source_id>.ts` per stored source.
- `migrations/<NNNN>_<name>.sql`: D1 migrations, one per table group, applied in order. `tests/d1.ts` applies
  them to an in-memory `node:sqlite` database behind a D1-shaped wrapper (`createTestDb()`), so tests run real SQL.
- `scripts/wrangler.mjs`: builds `.wrangler/app.wrangler.json` from `app.prod.env` and runs wrangler; `deploy` first
  applies `migrations/` to the remote D1 (stops on failure), then uploads `STRIPE_SECRET_KEY` and
  `STRIPE_WEBHOOK_SECRET` as Worker secrets through a temporary 0600 secrets file (empty ones skipped); `dev` first
  applies `migrations/` to its local D1.
  `scripts/prod-smoke.mjs` (`pnpm prod:smoke`): checks production at `MCP_URL` after a deploy, with no API key.
  `scripts/prod-health.mjs` (`pnpm prod:health <file>`): the smoke checks plus `mndex_status` (a load finished in the
  last 3 hours, no source with a `last_error`), written as a report to `<file>`; exit 1 when it finds problems.
  `.github/workflows/production-check.yml` runs it daily and keeps one open `production-check` issue, assigned to the
  owner, while problems last.
- `scripts/eval.mjs` (`pnpm eval <questions.json> <results.json>`): runs each case in `evals/questions.json`, in
  order, against `MCP_URL` (https, or http on loopback) with `Authorization: Bearer $EVAL_API_KEY`, and writes a
  summary plus every answer (up to 20,000 characters, the API key and any `whsec_` webhook signing secret hidden) and
  its checks (`error`, `min_results`, `contains`) to `evals/results/<name>.json`. A case with `"key": false` runs without the key; an arg
  `{"$from": "<case id>", "path": "<dot path>"}` takes a value from an earlier case's answer (`next_cursor`, `added.id`).
  A record counts a list's entries and a profile section's `items`; any other JSON object is one record.
- `scripts/local-live.mjs` (`pnpm local:live`): runs the real Worker locally (`wrangler dev --local`, D1 kept in
  `.wrangler/local-live/`) and fires ingest ticks against the live sources until every source has run once, then
  prints each source's result, rows stored and each table's size, and writes `.wrangler/local-live/result.json`.
  `--only <id,id>` (`onlySources`) runs just those sources in `.wrangler/local-live-only/`, every other source seeded
  never due (`onlySeedSql`), so the full run's database stays as it was.
- `scripts/local-serve.mjs` (`pnpm local:serve`): brings the `.wrangler/local-live/` D1 up to the current migrations
  and serves it with `wrangler dev --local` on `127.0.0.1:8787`; no account, no op. Its config sets the Worker var
  `MNDEX_INGEST=off`.
  `scripts/wrangler.mjs prod-data` (`pnpm local:prod`): the production config with the D1 binding `remote: true`,
  email off, no Cron Trigger and `MNDEX_INGEST=off`, served on `127.0.0.1:8788`, so local code reads and writes
  production rows but the ingest cannot run (the `INGEST_RUNNER` binding is dropped too). `wrangler dev` always serves `/cdn-cgi/local/scheduled`, with or without
  `--test-scheduled`; with `MNDEX_INGEST=off` the `scheduled` handler in `src/worker.ts` logs one line and loads
  nothing.
- `scripts/local-smoke.mjs` (`pnpm local:smoke`): writes `.wrangler/local-smoke.wrangler.json` (no account, D1 id
  `local`), applies `migrations/` and a seed to a local D1 in a temp folder (`--persist-to`), runs `wrangler dev --local`,
  fires one tick through `/cdn-cgi/local/scheduled?time=<ms>`, and checks the Worker over HTTP and MCP. The seed makes
  every `SOURCE_INFO` id never due, so the tick fetches nothing.
- `scripts/tracker/build.mjs`: renders `docs/endpoint-catalog.md` to `docs/endpoint-tracker.html`, with
  each step read from the repo (captures, samples, fixtures, source docs, registry, schema, tools) or
  ticked in `docs/endpoint-status.json`.
- `scripts/capture/`: records a source's endpoints into `captures/<id>/endpoints.json`, from a headless
  Chrome page load (plus a HAR) or from a Playwright CLI session's requests.
- `scripts/discover.mjs`: runs headless Claude Code sessions with `docs/discovery-prompt.md` until
  `docs/progress.md` has `ALL PARTS COMPLETE`. It defines the Sonnet `verifier` agent, keeps the Mac awake,
  retries a failed session every 15 minutes (24 in a row stop it), and stops after 3 sessions in a row
  leave `docs/progress.md` unchanged. It prints each tool call (verifier calls indented), the first line
  of each message and each session's summary, timestamped, from `claude -p --output-format stream-json`.
  It re-reads the prompt and `DISCOVERY_REQUEST_DELAY_MS` at the start of every session, so edits apply
  without a restart; changes to `discover.mjs` itself still need one.
- `docs/billing.md`: the billing, metering and alerts design (keys, Stripe, watch items and webhooks, public
  pages, `pnpm local:smoke`) and the owner's launch steps. README.md holds the plans and prices.
- `docs/discovery-prompt.md`: the discovery and build brief. Discovery outputs: `sources/registry.yaml`,
  `docs/sources/<id>.md`, `docs/schema/normalized.md`, `docs/coverage.md`, `docs/tool-ideas.md`,
  `docs/endpoint-catalog.md`, `docs/access-options.md`, `docs/progress.md`, `captures/<id>/`, `samples/<id>/`,
  `fixtures/<id>.json`.
  Build outputs: `migrations/`, `src/ingest/<id>.ts`, `src/tools/<name>.ts`.
- `TODO.md`: open work, as `T-NNN` items tagged `@owner` or `@ai`; its top section says how to add, tick and
  close items.

## Commands

```sh
pnpm lint                              # Biome lint and format check; `pnpm exec biome check --write` fixes
pnpm typecheck                         # src
pnpm typecheck:tests                   # src, tests, vitest.config.ts
pnpm test                              # whole suite (vitest run)
pnpm test tests/x.test.ts              # named test files
pnpm test:watch                        # vitest in watch mode
pnpm test:coverage                     # whole suite, fails below 100%
pnpm test:mutate --mutate src/a.ts     # StrykerJS on the named files (vitest.stryker.config.ts skips local-smoke when sources.ts is mutated)
pnpm tracker                           # write docs/endpoint-tracker.html and open it
pnpm capture <id> <url>                # record one page's endpoints (headless Chrome)
pnpm capture <id> --playwright <name>  # record what a playwright-cli session has requested so far
pnpm discover                          # unattended discovery and build sessions until ALL PARTS COMPLETE
pnpm local:smoke                       # whole Worker locally (local D1, test keys, one tick); no account, no op
pnpm local:live                        # every loader once against the live sources, locally; slow, polite
pnpm local:live --only <id,id>         # just those sources, into .wrangler/local-live-only/
pnpm local:serve                       # serve the local:live data at 127.0.0.1:8787/mcp; no account, no op
pnpm local:prod                        # local code on the PRODUCTION D1 at 127.0.0.1:8788/mcp; writes are real
pnpm worker:dev                        # local Worker, production settings, migrated local D1 with no data (op run)
pnpm worker:deploy                     # migrations, secrets and deploy through op run and app.prod.env
pnpm worker:deploy:dev                 # the same for the dev copy, through app.dev.env
pnpm worker:tail                       # stream production logs (op run)
pnpm prod:smoke                        # check production at MCP_URL (no API key)
pnpm eval <questions.json> <results.json>  # eval cases against MCP_URL with EVAL_API_KEY
```

## Gotchas

- `.github/workflows/ci.yml` checks every pull request and every push to `main`, and each push to `main` (or "Run
  workflow" on `main`) then deploys: `op run` with the repo secret
  `OP_SERVICE_ACCOUNT_TOKEN` (1Password service account "MNdex MCP Server", read-only on the `MNdex MCP Server` vault;
  token kept in `Private/MNdex MCP Server 1Pass SA Token`), then `pnpm prod:smoke` (up to 12 tries) against the repo variable `MCP_URL`
  (`https://mndex-mcp-server.mccorlabs.com/mcp`). The Worker is `mndex-mcp-server` on the account's
  `theory-of-mars.workers.dev` subdomain; D1 `mndex-mcp-server`; KV `mndex-mcp-server-oauth`. Each push to
  `develop` (or "Run workflow" on it) deploys the dev copy the same way with `app.dev.env` and smoke-tests the repo
  variable `DEV_MCP_URL`: Worker `mndex-mcp-server-dev`, D1 `mndex-mcp-server-dev`, KV `mndex-mcp-server-dev-oauth`,
  1Password item `MNdex MCP Server Dev`. A pull request only runs the checks. Migrations run before
  the new code and a rollback changes code only, so a migration must only add to the schema. GitHub Actions may not open
  pull requests in this repo, so no workflow does; Dependabot updates the pinned actions weekly.
- `app.prod.env` is committed. Its Cloudflare fields are 1Password references (vault and item `MNdex`); every
  field in `CLOUDFLARE_SETTINGS` (`scripts/wrangler.mjs`) must be filled or deploy refuses. Discovery
  settings (`DISCOVERY_REQUEST_DELAY_MS`) are plain values that `scripts/discover.mjs` reads directly.
  `SOURCE_REQUEST_DELAY_MS` (plain) and `SOURCE_USER_AGENT` (the owner's contact, from 1Password) become
  Worker vars; production ingestion paces and identifies itself with them, separate from discovery's delay.
  `agentFor` in `src/ingest/fetch.ts` changes it for two hosts that refuse it: Oracle BI gets ` Firefox/156.0`
  appended (`docs/sources/mmb-transparency.md`), and Eagan gets it without its `Mozilla/5.0 (compatible; ...)`
  wrapper (`docs/sources/eagan-bids.md`).
  `PRO_PAYMENT_LINK` and `BUSINESS_PAYMENT_LINK` (plain, optional, `https://` only) are Worker vars too.
- Email alerts are off until `EMAIL_FROM` (plain, optional, not in `CLOUDFLARE_SETTINGS`) is set in `app.prod.env`; it
  needs a domain onboarded in Cloudflare Email Service. Only then does `scripts/wrangler.mjs` add the `EMAIL`
  `send_email` binding and the `EMAIL_FROM` var.
- `pnpm capture` needs Google Chrome (or `CHROME_PATH`); the Playwright mode needs `playwright-cli` on
  `PATH`. `pnpm discover` needs `claude` on `PATH` and a claude.ai login: it drops `ANTHROPIC_API_KEY`
  and `CLAUDE_CODE_SUBAGENT_MODEL_FORCE`, loads only project settings, and allows only its `ALLOWED_TOOLS`.
- Biome skips `captures/`, `samples/` and Markdown under `docs/` (`biome.json`): the discovery run writes
  them, and their raw data and table padding would otherwise fail `pnpm lint` for every build chunk. It skips
  `evals/results/` too, which `pnpm eval` writes.
- `/oauth/mcp` is the claude.ai sign-in endpoint; `/mcp` (key or no key) and `/mcp/k/<key>` never see OAuth tokens.
  The OAuth resource is the request's origin plus `/oauth/mcp`, so tokens work only on the host that issued them, and
  plain http is refused except on loopback. `OAUTH_KV_NAMESPACE_ID` is a `CLOUDFLARE_SETTINGS` field.
  `COMPATIBILITY_FLAGS` in the `MNdex MCP Server Prod` item is `nodejs_compat,global_fetch_strictly_public`, and `localConfig`
  matches; the
  second flag turns on Client ID Metadata Documents and makes every outbound `fetch` go to the public internet.
- `/mcp` without a key is open on the Free limits, per IP. Calls with no `CF-Connecting-IP` header (local runs)
  share one `unknown` IP count.
- `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` are Worker secrets: `app.prod.env` points at the `MNdex MCP Server Prod` item and each
  deploy uploads the non-empty ones through `--secrets-file`; they never enter the built config. Stripe code throws
  when one is unset. Tests mock `fetch` and never call Stripe.
- Live tools cache answers in `live_cache` for up to 24 hours under a key with no code version, so a change to how a
  live tool matches or shapes its answer ships with a migration that empties `live_cache` (as `0021_clear_live_cache.sql` does).
- `src/worker.ts` exports only its default handler and the `IngestRunner` Durable Object class: workerd treats every
  named export of the main module as an entrypoint, which a Durable Object class is, and refuses to start on a plain
  constant. Vitest cannot catch this; `pnpm local:smoke` does.
- `scripts/wrangler.mjs` declares `IngestRunner` through `exports` (`INGEST_RUNNER`), not the legacy `migrations`
  array; wrangler refuses both together. workerd refuses jurisdictions ("Jurisdiction restrictions are not implemented
  in workerd"), so every local config (`localConfig`, and `devConfig` for `pnpm worker:dev`) sets the var
  `INGEST_JURISDICTION=none`; production never sets it, so the deployed ingest always runs in the `us` jurisdiction.
