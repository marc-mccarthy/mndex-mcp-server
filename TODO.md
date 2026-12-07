# To Do's

Created: 2026-12-07 · Last updated: 2026-12-07

Open work for MNdex, for the owner and for AI sessions. Details live in the linked docs; this file only tracks
what is left and who does it.

## How to use this file

- One line per item: `- [ ] T-NNN @owner|@ai Title. Next step. (links)`. IDs never change and are never
  reused; the next free ID is in the "Next ID" line below.
- `@owner` items need a person: money, a signature, an account, a phone call or a decision. `@ai` items are
  code, docs or research an AI session can do alone. `after T-NNN` means it waits on that item.
- Add: append to the right section with the next ID, then bump "Next ID". Found a bug or issue: add it under
  Issues. Done: tick the box, add the date and commit, and move it to Done. Dropped: move it to Done as
  `[~]` with the reason. Change an item in place; never renumber.
- AI sessions: read this file first, take the first unticked `@ai` item that is not waiting on an open item,
  and update this file in the same commit as the work (`T-NNN` in the commit message).
- Prune Done items older than 30 days; git history keeps them.

Next ID: T-039

## Launch (owner)

Steps from [docs/billing.md](docs/billing.md#launch-steps-owner), in order.

- [ ] T-001 @owner Create the Stripe account, the Pro and Business products (monthly prices with lookup keys
      `pro` and `business`) and their Payment Links (success URL
      `https://mndex-mcp-server.theory-of-mars.workers.dev/welcome?session_id={CHECKOUT_SESSION_ID}`). Put the link
      URLs in `app.env` as `PRO_PAYMENT_LINK` and `BUSINESS_PAYMENT_LINK`. Not needed for the Free plan to go live.
- [ ] T-002 @owner Paste the Stripe secret key and webhook secret into the `STRIPE_SECRET_KEY` and
      `STRIPE_WEBHOOK_SECRET` fields of the `MNdex` 1Password item (they exist, empty); the next deploy uploads them.
      after T-001
- [ ] T-004 @owner Merge `feat/docs` into `main` (type `/ship`); CI applies the migrations, deploys and smoke-tests
      production. Works before Stripe exists: the Free plan needs nothing else.
- [ ] T-005 @owner Add the Stripe webhook `https://mndex-mcp-server.theory-of-mars.workers.dev/stripe/webhook`
      (Developers → Webhooks) for `checkout.session.completed`, `customer.subscription.updated` and
      `customer.subscription.deleted`. after T-001 T-004
- [ ] T-031 @owner In Stripe's Customer Portal settings, allow switching between the Pro and Business prices and
      cancelling, and save the configuration; `/billing` answers 500 until it exists (docs/billing.md step 3).
      after T-001
- [ ] T-006 @owner Send the connector link to five prospects (general contractors, property managers, insurance
      agents) and ask whether they would pay $29 a month for license-change alerts. Adjust prices in
      `src/billing/plans.ts` from what they say. after T-004

## Data access (owner)

Each unlocks more data. Free asks first; paid ones only once revenue covers them. Details and contacts are in
[docs/access-options.md](docs/access-options.md) and [docs/progress.md](docs/progress.md).

- [ ] T-007 @owner Sign and return the AirNow Data Exchange Guidelines form
      (https://docs.airnowapi.org/docs/DataUseGuidelines.pdf) and tell the MPCA Data Desk. Unlocks `air_quality`.
- [ ] T-008 @owner Decide how to load CourtListener's bzip2 bulk files: approve a bzip2 library for a Worker reader,
      run a quarterly off-Worker filter that loads Minnesota dockets into D1, or ask Free Law Project about its API.
      Unlocks `court_cases_for`.
- [ ] T-009 @owner Ask the City of Minnetonka and the City of St. Louis Park to allow MNdex's User-Agent. Their
      Akamai returns 403, so `minnetonka-bids` and `st-louis-park-bids` will log 403 in `mndex_status`. after T-004
- [ ] T-010 @owner Ask Alcohol and Gambling Enforcement (651-201-7507) for a scheduled export of liquor licenses and
      owners, or to allow MNdex on its DataAccess page. Unlocks `age-liquor-licenses`.
- [ ] T-011 @owner Ask the Commerce Licensing Unit (licensing.commerce@state.mn.us, 651-539-1599) whether it publishes
      real estate, appraiser and insurance licensee lists, and on what reuse terms (`commerce-licenses`).
- [ ] T-012 @owner Ask the SOS Elections Division for the exemption its terms name, so MNdex may download election
      results and polling places automatically (`sos-election-results`).
- [ ] T-013 @owner Ask the agencies whose free bid or permit pages block bots to allow MNdex or send a feed:
      `osp-solicitations`, `hennepin-procureware`, `metro-council-bids`, `scott-county-bids`, `carver-county-bids`,
      `plymouth-bids`, `anoka-hennepin-schools-bids`, `mpls-schools-bids`, `mankato-permits`, `richfield-permits`,
      `mde-report-card`. One row each in docs/access-options.md.
- [ ] T-014 @owner Read the terms of the sources marked `unclear` and decide yes or no: `bsa-online`, `demandstar`,
      `questcdn`, `public-purchase`, `bids-and-tenders`, `eagan-permits`, `woodbury-permits`, `carver-county-permits`,
      `scott-county-permits`, `washington-county-septic`.
- [ ] T-015 @owner Later, once revenue covers it: Secretary of State Business Bulk Data ($710 per file, MBLS account
      and license agreement), licensing board lists (Dentistry $5 per license type; ask Medical Practice and Nursing),
      and licenses for the non-commercial-only sources (`duluth-bids`, `duluth-permits`, `duluth-licenses`,
      `public-notice-mn`, `commerce-licenses`, `dnr-lakefinder`, `dnr-commons`).

## AI

- [ ] T-016 @ai Build the `air_quality` tool from `mpca-air`. after T-007
- [ ] T-017 @ai Build the CourtListener loader and `court_cases_for` the way T-008 decides. after T-008
- [ ] T-018 @ai Build `age-liquor-licenses` ingestion against `fixtures/age-liquor-licenses.json`. after T-010
- [ ] T-019 @ai Build ingestion for each source T-009 to T-015 unlocks, one chunk each, through the VERIFICATION
      steps in docs/discovery-prompt.md.
- [ ] T-020 @ai Retry Legistar (Saint Paul, Hennepin, Ramsey, Dakota) for public meetings: its API answered 500
      (an outage) on the last try, and the calendar pages 403. Use only what answers without getting past a bot check.
- [ ] T-021 @ai Re-check `saint-paul-bids`: since 2026-12-06 every portal URL returns 200 with an empty body. Find
      whether the city moved its bids, and update the source or mark it skipped.

## Issues

- [ ] T-024 @ai `minneapolis-bids` sits behind a Cloudflare managed challenge (403), so it is blocked. Look for the
      city's bids in a feed or open-data source that does not challenge, or mark it skipped.
- [ ] T-025 @ai The Minneapolis LIMS meeting calendar returns a Cloudflare challenge. Look for the city's open-data
      meeting feed instead.
- [ ] T-026 @owner Delete the 7.4 MB browser export `.playwright-cli/Contracts-2-0---Main-Report.csv` (gitignored
      leftover from discovery) when convenient.
- [ ] T-030 @ai A paying customer who reuses an old Subscribe link is charged a second time on a new Stripe
      customer; MNdex logs `stripe event <id> ignored` and keeps the old plan. Cancel and refund that duplicate
      subscription automatically through the Stripe API, so the owner never has to.
- [ ] T-032 @ai (in progress) The full `pnpm local:live` run (2026-12-07): 22 sources ok, 15 still resuming, 19
      failed. Most fail the whole source on one record: `dli-licenses` (status "Withdrawn"), `metrogis-parcels`
      and `open-parcels` (a parcel with no PIN), `mngeo-health-facilities` (a duplicate), `connex` (an unexpected
      host), `anoka-county-bids` (a new layout), report files at `bloomington-permits`, `burnsville-permits`,
      `moorhead-permits`, `rochester-licenses` and `rochester-permits`, and EnerGov contacts at
      `cottage-grove-permits`, `shakopee-licenses` and `shakopee-permits`. Also `mmb-transparency` (user agent
      refused; fixed by a per-site agent in `src/ingest/fetch.ts`), and `eagan-bids` (agent refused, same fix) and
      `mndot-lettings` (connection lost). `minnetonka-bids` and `st-louis-park-bids`
      are 403s (T-009). Fix: skip and count bad records, report them in `mndex_status`, re-run each live.
- [ ] T-035 @ai `rows_skipped` and `last_warning` show only the last tick, so a pass that skips records on one
      tick and finishes on another reports too few. Keep per-pass totals in `ingest_state` with an `in_pass` flag
      (a cursor alone cannot tell a paused pass from a finished one), reset when a pass starts.
- [ ] T-038 @ai Small leftovers in the report-file permit loaders: a key on a cursor's `skipped` list is never
      dropped when its report leaves the listing; `notNewerThan` is copied in three loaders (export it once); and no
      Moorhead test covers a dated report over a permit with no date, or the reverse.

## Ideas

- [ ] T-027 @ai Measure each table's real size after the first full ingest and compare with the estimates in
      docs/schema/normalized.md (the paid plan includes 5 GB of D1 storage). The partial local load measured 785 MB:
      permits 517 bytes a row, parcels 534, people_index 163, environmental sites 452. A full load should be about
      4 to 5 GB: under D1's 10 GB cap, near the 5 GB included ($0.75 per GB a month above it). Recheck after the
      first full production load.
- [ ] T-028 @ai Add a weekly owner digest to `mndex_status`: sources failing, last errors, rows changed.
- [ ] T-029 @owner Pick a custom domain for MNdex and add it to Cloudflare. workers.dev works for the MCP server,
      but email alerts (T-023) need a domain on Cloudflare DNS to send from; the account has none today. Then onboard
      it in Cloudflare Email Service and set `EMAIL_FROM` (for example `alerts@<domain>`) in `app.env`.

## Done

- [x] T-037 (2026-12-07) `moorhead-permits` leaves a skipped post unloaded, so the next pass retries it.
- [x] T-036 (2026-12-07) The Accela search runner counts each window searched, so one one-record window no longer
      fails the whole source.
- [x] T-034 Production `COMPATIBILITY_FLAGS` in the `MNdex` item is `nodejs_compat,global_fetch_strictly_public`
      (2026-12-07).
- [x] T-023 Email alert digests (`mndex_alert_email`, at most one a day, Cloudflare Email Service binding `EMAIL`),
      off until `EMAIL_FROM` is set (T-029) (2026-12-07, 9f65348).
- [x] T-022 OAuth sign-in at `/oauth/mcp` with `@cloudflare/workers-oauth-provider` 1.2.4: consent page takes the
      customer's API key, grants slide 30 days while used and end a year after sign-in, dead grants are revoked
      (2026-12-07, fe9b44f and 34779d2).
- [x] Security review of billing and accounts: IPv6 /64 limits, webhook host rules, Customer Portal plan changes,
      random upgrade tokens, POST-only key reveal, no framing, no raw database errors, usage pruning (2026-12-07,
      d31fb5a and 033f1b9).
- [x] T-033 A failing source now waits 6 hours, or its own interval if shorter, before the next try, instead of
      being retried every hourly tick (2026-12-07).
- [x] T-003 `SOURCE_USER_AGENT` set in the `MNdex` item: `Mozilla/5.0 (compatible; MNdex/1.0; +<home page>)`,
      naming MNdex's home page instead of a personal contact (2026-12-07).
- [x] Deploy setup (2026-12-07): D1 `mndex-mcp-server`, KV `mndex-mcp-server-oauth`, Cloudflare token
      `Secrets/MNdex Cloudflare API Token`, `MNdex` item with every `app.env` field, service account "MNdex MCP
      Server" (`Secrets/MNdex 1Pass SA Token`), GitHub secret `OP_SERVICE_ACCOUNT_TOKEN` and variable `MCP_URL`,
      and the CI deploy job.

- [x] Discovery and build of Parts 1 to 3 and the paid launch: 30 tools, 1,111 tests at 100% coverage, local smoke
      test passing (2026-12-07, `ALL PARTS COMPLETE` in docs/progress.md).
