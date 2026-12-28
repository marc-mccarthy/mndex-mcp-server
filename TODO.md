# To Do's

Created: 2026-12-07 · Last updated: 2026-12-24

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

Next ID: T-082

## Launch (owner)

In order. How billing works is in [docs/billing.md](docs/billing.md).

- [ ] T-001 @owner Create the Stripe account, the Pro and Business products (monthly prices with lookup keys
      `pro` and `business`) and their Payment Links (success URL
      `https://mndex-mcp-server.mccorlabs.com/welcome?session_id={CHECKOUT_SESSION_ID}`). Add the link
      URLs as `PRO_PAYMENT_LINK` and `BUSINESS_PAYMENT_LINK` fields in both 1Password items, and add their lines to
      `app.prod.env` and `app.dev.env`. Not needed for the Free plan to go live.
- [ ] T-002 @owner Paste the Stripe secret key and webhook secret into the `STRIPE_SECRET_KEY` and
      `STRIPE_WEBHOOK_SECRET` fields of the `MNdex MCP Server Prod` 1Password item (they exist, empty); the next
      deploy uploads them. after T-001
- [ ] T-005 @owner Add the Stripe webhook `https://mndex-mcp-server.mccorlabs.com/stripe/webhook`
      (Developers → Webhooks) for `checkout.session.completed`, `customer.subscription.updated` and
      `customer.subscription.deleted`. after T-001 T-004
- [ ] T-031 @owner In Stripe's Customer Portal settings, allow switching between the Pro and Business prices and
      cancelling, and save the configuration; `/billing` answers 500 until it exists.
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
- [ ] T-020 @ai `legistar-meetings` (Saint Paul and Dakota County meetings from the Legistar Web API) is merged and
      deployed (2026-12-21) but loads nothing yet: the API's Akamai edge has answered 403 to every request since
      2026-12-10 (rechecked 2026-12-19 and 2026-12-21). The source fails and backs off on its own, with the error in
      `ingest_state.last_error`. Once T-067 brings a token or an allowlisted User-Agent, check one request answers 200,
      then confirm a run stores meetings and they show in `mndex_upcoming_meetings`.

## Issues

- [ ] T-024 @owner `minneapolis-bids`: eSupplier sits behind a Cloudflare challenge; the city's own pages (upcoming
      RFPs, bid tabulation PDFs) answer, but its terms forbid reuse without written consent. Ask the city (311) for
      consent or a feed, or mark it skipped.
- [ ] T-025 @owner Register for a Minneapolis LIMS API key (lims.minneapolismn.gov/v2/api/registration; free, sent by
      email) and put it in the `MNdex MCP Server Prod` and `MNdex MCP Server Dev` 1Password items; its
      `search/meetingCalendar` gives council and board meetings. Then an @ai item builds the loader.
- [ ] T-030 @ai A paying customer who reuses an old Subscribe link is charged a second time on a new Stripe
      customer; MNdex logs `stripe event <id> ignored` and keeps the old plan. Cancel and refund that duplicate
      subscription automatically through the Stripe API, so the owner never has to.
- [ ] T-039 @ai `bloomington-permits` skips its November 2023 file (`Buidling Permits Issued November 2023.xlsx`):
      it has no "Date Issued" column. Read that file's columns and teach the reader its layout.
- [ ] T-040 @owner Decide whether to keep Burnsville's 2 MB report limit (PR #15). July 2025 (15 MB) seemed to crash
      the run on 2026-12-09, but the same old code read it fine on 2026-12-10 09:00, so the cause is unconfirmed.
      Recommended: keep it as a safety guard; its 13 permits are stored and are only skipped on a full reload.
- [ ] T-047 @owner Decide whether an answer that has records should still name sources that never finished a load
      (today only empty answers do). State contracts, for example, hold only 1995–2013 start dates so far.
- [ ] T-048 @owner Decide what `mndex_new_bids` "new" means: first seen by MNdex (today; a source's first load shows
      months-old bids as new) or posted since the date where the source gives a posted date.
- [ ] T-049 @owner Decide whether business profiles should rank exact name matches first and label rows matched only
      by the first words ("The Snelling Company" also matches "Snelling Ave ..." sites and payments).
- [ ] T-050 @owner Decide how `mndex_bill_hearings` should describe its history: the calendar is read 14 days ahead
      from 2026-12-09, so past hearings are not known; an empty answer says nothing about that.
- [ ] T-052 @ai Confirm the Blaine repair after Blaine's next run: the 10 permits with another CSV row in their
      description are rewritten, the swallowed ones (B26-04321 ...) are stored, and the load passes 2026-12-08.
- [ ] T-053 @owner Decide whether a bare trailing unit word ("... N SUITE") and "SUITES" should be dropped from
      `address_norm`. Five rows today; fixing stored rows needs a 3.3-million-row backfill, so batch it with the next
      normalization change.
- [ ] T-056 @owner Decide whether a run that dies should show in `mndex_status` (a "run started at ... has not
      finished" mark was tried in PR #15 and removed: it made running sources look failed).
- [ ] T-058 @owner Connex: Northfield lies in Rice and Dakota counties; store Rice (27131, its main county, as
      `blaine-bids` does for Blaine) for its 8 bids, or leave them without a county? Consultants (59 bids) have none.
      Also: Connex names Saint Paul `city-st-paul`, the Saint Paul loaders `city-saint-paul`.
- [ ] T-059 @owner St. Cloud permits (5,527) have no county and St. Cloud spans Stearns, Benton and Sherburne. A
      parcel match finds 16 of 1,000 today: open-parcels has no city for Sherburne or most of Stearns, so their
      address_norm is empty. Wait for open-parcels to fill the city from another field (medium work), or leave them?
- [ ] T-060 @owner Licenses kept `active` past the expiry the source publishes: all 297 Saint Paul `active` rows and 856
      Minneapolis ones. Recommended: add a read-time `past_expiry` flag to every business license answer (as bids show
      `past_due`); decide also whether `status: "active"` should leave those rows out.
- [ ] T-061 @ai State Register: large logo digits on issue 51:23 page 24 are said to read as headings; 51:23 is not in
      `.cache/state-register/`, so fetch it (mn.gov only 00:00–12:00 UTC) and confirm before changing anything.
- [ ] T-067 @owner Ask the Legistar clerks of Saint Paul, Dakota, Hennepin and Ramsey counties for a Legistar Web API
      token or to allow MNdex's User-Agent: the API's Akamai edge answers 403 to Hennepin and Ramsey always, and on
      2026-12-10 to every client after about a dozen requests in an hour (docs/access-options.md).
- [ ] T-068 @ai `saint-paul-bids`: read plan holders (`AwardedStatus` Yes gives the awardee, to contract_awards)
      and bid tabulations (every bidder and amount, to award_bidders), per docs/sources/saint-paul-bids.md.
- [ ] T-073 @owner GitHub has no `develop` branch and no branch rules (`gh api repos/marc-mccarthy/mndex-mcp-server/rulesets`
      answers `[]`; `.../branches/develop` answers 404). Create `develop` from `main`, require the `gate` check on
      `develop`, and let `main` take pull requests from `develop` only. Until then a direct push to `main` deploys
      without tests: `.github/workflows/deploy.yml` does not run them again.
- [ ] T-080 @ai Tool descriptions and comments still say "hourly" (`src/server.ts:62,143,154,171`,
      `src/ingest/scheduler.ts:315`); the load is weekly since 2026-12-28 (`CRON_SCHEDULE` is `0 9 * * 1`). Reword
      to "scheduled", with the tests that pin those texts.
- [ ] T-081 @owner The load is weekly on both copies to keep D1 writes inside the plan. Choose a shorter schedule
      once the app has users; after the unchanged-record fix a full pass writes about one row per record.
- [ ] T-075 @owner No `lefthook.yml` and no `prepare` script (`ls lefthook.yml` fails), which the standard asks for.
      Needs your OK to add `lefthook` as a dev dependency.
- [ ] T-076 @owner `WORKERS_DEV` is now `false` in both 1Password items (it was `true`). The next deploy of each copy
      turns off its `workers.dev` address; a client added with that address (`evals/results/production.json:3` used
      it) must be added again with the mccorlabs.com one. Set the field back to `true` before merging if one must keep
      working.
- [ ] T-078 @ai `pnpm test:coverage` fails its 100% threshold on the last commit too (statements 99.98%, branches
      99.94%): `alert-email.ts:139`, `alert-webhook.ts:68` and `bloomington-bids.ts:85` are uncovered. Add the tests.
- [ ] T-079 @ai `pnpm lint` fails on this Mac on `.claude/settings.local.json` ("Formatter would have printed"):
      only the global gitignore hides it, which Biome does not read. CI is not affected. Add `!.claude` to
      `files.includes` in `biome.json`.
- [ ] T-077 @owner Discovery is finished (`ALL PARTS COMPLETE` in docs/progress.md). Decide whether to delete the
      2,415-line log docs/progress.md together with `pnpm discover` (`scripts/discover.mjs`, which reads it) and
      docs/discovery-prompt.md. Every open `NEEDS-HUMAN` line in the log is already an item here.

## Ideas

- [ ] T-027 @ai Measure each table's real size after the first full ingest and compare with the estimates in
      docs/schema/normalized.md (the paid plan includes 5 GB of D1 storage). The partial local load measured 785 MB:
      permits 517 bytes a row, parcels 534, people_index 163, environmental sites 452. A full load should be about
      4 to 5 GB: under D1's 10 GB cap, near the 5 GB included ($0.75 per GB a month above it). Recheck after the
      first full production load.
- [ ] T-028 @ai Add a weekly owner digest to `mndex_status`: sources failing, last errors, rows changed.
- [ ] T-029 @owner Turn on email alerts (T-023). `mccorlabs.com` is on Cloudflare DNS and the MCP server answers at
      `mndex-mcp-server.mccorlabs.com`. Onboard the domain for sending in Cloudflare Email Service without breaking its
      hosted-mailbox records, then add an `EMAIL_FROM` field (for example `alerts@mccorlabs.com`) to both 1Password
      items and its line to `app.prod.env` and `app.dev.env`, and deploy.

## Done

- [x] T-070 (2026-12-24) Env files hold only 1Password references. `SOURCE_REQUEST_DELAY_MS` and
      `OBSERVABILITY_HEAD_SAMPLING_RATE` (as `1.0`, so `op run` does not hide every digit 1) are fields in both items;
      the discovery delay is `REQUEST_DELAY_MS` in `scripts/discover.mjs`.
- [x] T-071 (2026-12-24) The empty `PRO_PAYMENT_LINK`, `BUSINESS_PAYMENT_LINK` and `EMAIL_FROM` lines are gone;
      `scripts/wrangler.mjs` treats a missing one as empty. T-001 and T-029 say how to add them.
- [x] T-072 (2026-12-24) Env files have no comment or blank lines; the facts are in `AGENTS.md` Gotchas.
- [x] T-069 (2026-12-22) Scheduler tests pin each limit on both sides: a source's late retries (12 minutes, 3 queries
      over), the state saves' (12 minutes), the alert steps' 14.5-minute stop and the `email alerts` log label, the
      backfill page (30 seconds, not from 13 minutes in, only for a backfill pending at the tick's start);
      the redundant `kept === undefined` check at the checkpoint fallback is gone (`kept` is only set when
      `tooManySkipped(skips)` already holds); `scheduler.ts` went from 95.03% to 100%. `stryker.config.json` runs vitest through
      `vitest.stryker.config.ts`, which leaves out tests/local-smoke.test.ts only while Stryker mutates
      `src/tools/sources.ts`, so that file now runs: 100% (309 of 309), with tests that every source has a name and an
      https link and that `sourceStatus` reads nothing for no sources.
- [x] T-021 (2026-12-10) `saint-paul-bids` loads every Supplier Portal event (City, Library and SPRWS) into opportunities, with
      open events' descriptions; the portal needs its SSO servlet called first since about 2026-12-06. Awards and
      tabulations are T-068.
- [x] T-066 (2026-12-10) `closeDroppedAddresses` treats addresses joined by commas, "or" or "and" (", and" too, any
      case) as one at a line's end or before punctuation (mid-sentence, "Contact <a>, <b> for help" still reads
      "Contact, for help"; no saved page has one), drops a comma left before an address at a line's end (Blaine bid 78), leaves no space inside
      brackets or quotes but keeps it before a quote that opens the next words, drops a line that held only an
      address, and leaves text with no dropped address untouched.
- [x] T-038 (2026-12-10) `notNewerThan` lives once in `src/ingest/report-permits.ts`, with a test of the dated and undated
      cases. Dropped: a key left on a cursor's `skipped` list after its report leaves the listing changes nothing
      (`readOrRetry` only acts on the key it reads).
- [x] T-062 (2026-12-10) Blaine: every record number page 1 of the search shows must be in the day's export, so a
      file from another day that fits the page range fails the day (checked on a real page 1 of 3, saved as a sample).
- [x] T-063a (2026-12-10) A dropped e-mail address no longer leaves "or ." in bid descriptions (CivicPlus
      `document.write` scripts and Shakopee mailto links); migration 0027 fixed the 6 stored rows.
- [x] T-061a (2026-12-10) State Register joins an ordinal superscript to its number ("704 S 2nd Street",
      "December 14th", which `DATE` now reads) and reads `eBidDocTM #` as a QuestCDN id; checked on 7 real issues.
- [x] T-038a (2026-12-10) Burnsville and Moorhead keep the month or post cut short by the budget on the cursor
      (`partial`), so its unreadable rows are not counted again when it is reread (`rows_skipped` was too high).
- [x] T-059a (2026-12-10) A Blaine permit with a blank County takes the one county of the parcels at its address
      (about 4,600 of 4,938 match); migration 0026 fills the stored ones; the export's own County still wins.
- [x] T-060a (2026-12-10) EnerGov license status `Fees Paid` maps to `other`, not `pending` (Cottage Grove's 2007
      rentals still read Fees Paid); both loaders reload their whole search each pass, so stored rows follow.
- [x] T-058a (2026-12-10) Connex maps Coon Rapids, Grand Rapids, Maple Grove, Marshall, New Ulm, Robbinsdale and
      St. Paul to their county; migration 0025 filled the 19 stored bids.
- [x] T-063b (2026-12-10) EnerGov permit contacts named only by a mask ("*******", 12 Saint Paul rows, q066) are
      dropped; migration 0024 deleted the stored ones.
- [x] T-057 (2026-12-10) A loader may checkpoint a cursor it could pause on; a run that then fails saves the last
      checkpoint as an unfinished pass (`blaine-permits` after each day, `rochester-permits` after each chunk and file),
      so a failure no longer sends it back to where the run started. Other loaders can adopt it the same way.
- [x] T-064 (2026-12-10) `emailAlerts` gives up a send after 10 seconds: the customer waits the day (the email may
      still arrive) and the items keep their cursors, so the next digest repeats the changes rather than lose them.
- [x] T-062b (2026-12-10) Blaine milestones qualified after " - " keep their status: "Issued - 180 Day Extension" is
      `issued`, "Finaled - Pending Escrow" is `finaled`; migration 0023 fixed the 142 stored rows.
- [x] T-065 (2026-12-10) The Bloomington bids test name no longer claims a "names no type" case, and the migration
      0022 test keeps a non-Connex "City of" row with no county unchanged.
- [x] T-026 (2026-12-10) The `.playwright-cli/` export it asked to delete is no longer in the checkout.
- [x] T-054 (2026-12-10, 143f186) Production-check issue #12 re-run: 4 left, down from 19. `blaine-permits` waits for its next
      run (T-052); `dli-licenses` (timeout) and `leg-schedule` (network lost) retry on their own; `minnetonka-bids` is a
      real 403 block (T-009).
- [x] T-041 (2026-12-10, b3e606d) No alert webhook or email starts if it could end past 14.5 minutes into the tick; those
      customers wait for the next tick. A send that hangs is given up after 10 s (T-064).
- [x] T-055 (2026-12-10, 2de9a0c) Eval cases q055, q067, q068, q071, q072, q084 and q196 expect what production data can
      show; `scripts/eval.mjs` hides webhook signing secrets; `evals/results/production.json` committed without one.
- [x] T-046 (2026-12-10, 1daf9d7, 9d09a89) Connex drops a leading "City of" from a contract's city and maps St. Louis Park to 27053.
- [x] T-045 (2026-12-10, 6abfd54, 4ac372a) `bloomington-bids`: a bid whose title names no type keeps its stored type; an open one with
      none stored reads its page's Request Type until one is stored (a failed page is logged and leaves `other`).
- [x] T-044 (2026-12-10, 54470dd, 143f186) `mndex_bill_hearings` takes either year of a two-year Legislature and finds bills stored
      under either year of it (2026 finds the 2025 links).
- [x] T-043 (2026-12-10, 9e40776) `leg-schedule` reads a joint commission's `Room:` and bold `Agenda:` (real page
      `samples/leg-schedule/cal-details-c_2347.html`); the next daily run fills the stored meetings.
- [x] T-051 (2026-12-10, 8f75dd9) Removed the eval's watch items 2 and 3 with `mndex_watch_remove`; the owner's account has no
      watch items, webhook or alert email again (checked independently in production).
- [x] T-042 (2026-12-10, a0a2b28) `mndex_search_bids` uses a due day with no time (an ISO `due_text`, as that day's end) in
      its due window and its order.
- [x] T-004 (2026-12-08) `feat/docs` merged into `main` (PR #1); CI deploys every push to `main`.

- [x] T-032 (2026-12-07) Live re-run of the 19 sources that failed: 14 now load (6 finished a pass; `connex`,
      `cottage-grove-permits`, `dli-licenses`, `metrogis-parcels`, `mndot-lettings`, `open-parcels`,
      `rochester-permits` and `shakopee-permits` are mid-pass with no error). Still failing: `minnetonka-bids` and
      `st-louis-park-bids` (403, T-009), `rochester-licenses` (Cloudflare challenge on detail pages; never worked
      around), `shakopee-licenses` (one contacts call answered 401 once; the same call answered 200 minutes later,
      so it retries in 6 hours) and `mmb-transparency` (2 contract rows with no id; fixed, now skipped and counted).
- [x] T-035 (2026-12-07) `rows_skipped` and `last_warning` add up over every tick of a pass (`in_pass`, migration
      `0017_ingest_pass.sql`).
- [x] T-037 (2026-12-07) `moorhead-permits` leaves a skipped post unloaded, so the next pass retries it.
- [x] T-036 (2026-12-07) The Accela search runner counts each window searched, so one one-record window no longer
      fails the whole source.
- [x] T-034 Production `COMPATIBILITY_FLAGS` in the `MNdex MCP Server Prod` item is `nodejs_compat,global_fetch_strictly_public`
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
- [x] T-003 `SOURCE_USER_AGENT` set in the `MNdex MCP Server Prod` item: `Mozilla/5.0 (compatible; MNdex/1.0; +<home page>)`,
      naming MNdex's home page instead of a personal contact (2026-12-07).
- [x] Deploy setup (2026-12-07): D1 `mndex-mcp-server`, KV `mndex-mcp-server-oauth`, Cloudflare token
      `Secrets/MNdex Cloudflare API Token`, `MNdex MCP Server Prod` item with every `app.prod.env` field, service account "MNdex MCP
      Server" (`Private/MNdex MCP Server 1Pass SA Token`), GitHub secret `OP_SERVICE_ACCOUNT_TOKEN` and variable `MCP_URL`,
      and the CI deploy job.

- [x] Discovery and build of Parts 1 to 3 and the paid launch: 30 tools, 1,111 tests at 100% coverage, local smoke
      test passing (2026-12-07, `ALL PARTS COMPLETE` in docs/progress.md).
