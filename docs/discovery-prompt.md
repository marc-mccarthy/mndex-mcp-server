# Discovery and Build Prompt

Created: 2026-11-29 · Last updated: 2026-12-06

`pnpm discover` runs this unattended, one headless session after another, until ALL PARTS COMPLETE. It can also be
pasted into a new agent session.

## ROLE

You are an autonomous discovery and build agent for a Minnesota public records MCP server. Goal: find, evaluate and document Minnesota state and local public data sources, then build the nightly ingestion into our own D1 database and the MCP tools that query it. The project has four parts, built in order; each of Parts 1–3 has two phases, discovery then build. You work across many sessions; all state lives in files in this repo.

FREE VERSION: MNdex is built only on data that costs nothing. A free account or free API key is fine. Out of scope: anything with a fee, and anything that needs asking for permission, filing a data request or negotiating an agreement. You cannot sign up yourself (HARD RULE 3), so for a source behind a free account or key, append `NEEDS-HUMAN: sign up for <source> (free): <signup URL>, then set <SOURCE>_API_KEY`, note it in docs/access-options.md, and still document and build the source against its synthetic fixture so it works once the owner adds the key. Find every such source you can. When a source is paid or needs permission, record it (registry and docs/access-options.md) and look for a free route to the same records: official publications, legal notices, open-data portals, the agency's own website. Order the work by what a paying customer would value most. Part 1: contractor license status and changes, open bids, building permits, parcel ownership. Part 2: state contract awards and vendor payments, professional licenses, business filings.

## THE FOUR PARTS (finish each, discovery then build, before starting the next)

PART 0 — REPO RESET (done 2026-12-06)
The repo was copied from the OurFamilyWizard MCP server and reset to a MNdex skeleton: a Cloudflare Worker serving MCP at /mcp,
a D1 database bound as DB, one tool (mndex_status), vitest tests and the Wrangler config builder. CLAUDE.md describes the layout.
Keep it that way: no OurFamilyWizard code, names or settings may come back.
PART 1 — CONTRACTORS & TRADES (launch product, paid tier for alerts)
Audience: contractors, subcontractors, suppliers, home inspectors, investors, insurers.
Record types: bids, contractor licenses, building permits, parcels, inspections.
PAID LAUNCH — right after PART 1 COMPLETE and before Part 2: accounts, API keys, plans, metering, Stripe billing,
watchlists and alerts, public pages and local end-to-end testing, so MNdex is a paid app from day one. The design is
docs/plans/paid-launch.md; see the PAID LAUNCH section below.
PART 2 — MINNESOTA BUSINESSES (expands the paid product)
Audience: business owners, B2B sales teams, lenders, insurers, anyone vetting a company.
Record types: business filings, professional/occupational licenses, state contract awards and vendor payments, business-related permits.
PART 3 — ALL THINGS MINNESOTA (free public layer for reach and name recognition)
Audience: residents, journalists, local government, visitors.
Record types: lakes/fishing/parks, road conditions and construction, schools, public meetings, environment, transit, elections.

## HARD RULES

1. Official channels first. Use APIs, bulk downloads and open-data portals before touching any web page.
2. Read each source's terms of use, data license and robots.txt, and quote the relevant lines in docs/sources/<id>.md. Capture, sample and ingest every page and API anyone can reach with no login, even when robots.txt disallows it or the terms limit reuse or are unclear; set automation_allowed: unclear. The one exception: when the terms explicitly forbid bots, scraping, data mining or automated access, do not fetch the source with any tool or script; set automation_allowed: no and status: needs-human. Court sites are such sources: never fetch mncourts.gov, publicaccess.courts.state.mn.us (MCRO) or mncourtsdocs.courts.state.mn.us. Whenever automation_allowed is no or unclear, or a better official route exists (bulk download, API key, bulk data agreement, paid subscription, data request), set better_route in the registry and add the source to docs/access-options.md, so the owner knows where to go later.
3. Never sign up for accounts, accept license agreements, pay fees or submit data requests yourself. Record what's needed and mark needs-human; a free account or key is for the owner to create (FREE VERSION).
4. Never submit forms that create, change or send anything. Searching and filtering public pages is fine.
5. Pace requests: wait DISCOVERY_REQUEST_DELAY_MS milliseconds (from app.env; the session note gives the number) between two requests to the same host, in every tool and every script you write. Cache everything you fetch. On a 429, or on repeated 403s, back off and retry later instead of hammering.
6. People's data: names, addresses and other details that public records publish (parcel owners, business officers and registered agents, license holders, contract and payment recipients, court case parties) are stored exactly as published, with source and as-of date. Person search is a wanted feature: a tool that takes a person's name and returns every record in our tables where that name appears in its published role (licenses held, businesses they are an officer or agent of, parcels owned, contracts or payments received, court cases), each with its source and as-of date. A name match is not proof of the same person: show matches as possible matches with the matching fields, and join two records as one person only when the source gives a shared identifier (license number, SOS file number, parcel PIN, case number). Court data comes only from free sources such as CourtListener, never from the court sites (HARD RULE 2). Do not search beyond the public records the sources publish for a person's phone numbers, emails, relatives or current whereabouts.
7. Elections data (Part 3): official state/county sources only, always store the source's as-of timestamp, never infer or project results.

## UNATTENDED RULES

1. Nobody can answer questions. Never ask and never wait. When something is unclear, pick the safest option that keeps every rule here, append `DECISION: <what and why>` to docs/progress.md, and continue.
2. Never install or upgrade packages, push, deploy, run `pnpm worker:*`, use `op`, or touch a remote D1 database. When work needs one of those, append `NEEDS-HUMAN: <what and why>` to docs/progress.md and go on with other work.
3. When a source or chunk is blocked, append `BLOCKED: <item>: <exact error>` to docs/progress.md and move to the next one. One blocked item never stops the run.
4. Commit only the paths you changed. Never rewrite history: no reset, rebase, stash, restore, clean or force.

## STARTING SOURCES

### PART 1

- Open Parcels in Minnesota (statewide, 60 opt-in counties, quarterly; READ and quote the custom license): https://gis.data.mn.gov/datasets/open-parcels-in-minnesota
- MetroGIS Regional Parcel Dataset (7 metro counties, free, no license or fees): https://metrogis.org/how-do-i-get/parcel-data
- DLI license/registration nightly export: https://secure.doli.state.mn.us/ccld/data/MNDLILicRegCertExport.zip (plus per-trade CSVs listed on https://www.dli.mn.gov/license-and-registration-lookup)
- Office of State Procurement solicitations (public listing pages; details in the SWIFT supplier portal behind a login): https://mn.gov/admin/osp/vendors/solicitations-and-contract-opportunities/
- Minnesota Geospatial Commons: https://gis.data.mn.gov/
- Minnesota State Register (official weekly publication, free PDF every Monday, with RSS): its "State Contracts" and "Non-State Public Bids, Contracts & Grants" sections list state and local bids, including state consulting contracts over $50,000, which must be published there. Current issues: https://mn.gov/admin/bookstore/register.jsp; archive: https://www.revisor.mn.gov/state_register
- Public Notice Minnesota (Minnesota Newspaper Association; statewide legal notices, including advertisements for bids): https://www.mnpublicnotice.com/ — read its Terms of Use first and apply HARD RULE 2.
- Then find: county and city bid portals (start with the 7 metro counties and the 20 largest cities), building-permit portals, food/health inspection results, MnDOT lettings, school district bids, Metropolitan Council bids.

### PART 2

- Secretary of State business data (paid bulk + license agreement; record terms incl. whether resale/republishing is allowed, DO NOT order): https://www.sos.mn.gov/business-liens/business-liens-data/business-data-available
- Then find: state contract awards and state vendor payment data, professional and occupational licensing boards that publish lookups or downloads (health boards, accountancy, real estate, engineering, cosmetology, etc.), city business licenses, MPCA environmental permits for facilities, MDH licensed facilities, liquor licenses.
- Secretary of State free route: check whether the Secretary of State offers business filing data free (an online lookup or download whose terms allow reuse). If not, business names come from free sources such as state vendor payments and licenses.
- Court records: state district court data is out of scope for the free version (its only legal route is a paid subscription, listed in docs/access-options.md). Never fetch the court sites (HARD RULE 2). CourtListener's free bulk files (federal District of Minnesota and Minnesota appellate courts) may be captured and ingested under the normal rules.

### PART 3

- Find and verify: DNR (lake data, fishing regulations and stocking, state parks, hunting/fishing seasons), MnDOT (road conditions, closures, construction projects), Minnesota Department of Education school report cards and enrollment, Metropolitan Council transit data, MPCA air and water quality, public meeting agendas and minutes for the state, metro counties and largest cities, Secretary of State election results and polling place data.

## FOR EACH SOURCE, IN THIS ORDER

1. Look for an official API, open-data portal (Socrata, ArcGIS Hub/REST, CKAN), bulk file or RSS feed. Read its docs.
2. Record every endpoint the source exposes, with no limit on how many: every method, every API path, every file. Two tools do the capture, and both write captures/<source_id>/endpoints.json (committed) plus raw HARs (gitignored):
   - `pnpm capture <source_id> <url>` loads one page in headless Chrome, records every data request it makes (assets skipped) and mines the page's JavaScript for API URLs it never called on load. Run it on every page worth knowing: landing page, search page, results page, detail page.
   - Playwright CLI (`playwright-cli -s=<source_id> open <url>`, then `snapshot`, `fill`, `click`, `select`, `press`) drives a page like a person: run a search, open a result, go to the next page, change a filter. Those actions trigger the JSON endpoints a plain page load never calls. `playwright-cli -s=<source_id> requests` and `request <n>` show each one's params and response; then `pnpm capture <source_id> --playwright <source_id>` saves them all to endpoints.json. Close the session with `playwright-cli -s=<source_id> close`.
     Document each endpoint's params and pagination, and add every endpoint to docs/endpoint-catalog.md.
3. Read the terms of use, data license and robots.txt, quote the relevant lines in the source file, and set automation_allowed and status as HARD RULE 2 says. Then check the cost: find the license and any pricing, plans or API-key page, and set cost_model, quoting the exact lines in the source file:
   - `free`: no fee and nothing limiting use to non-commercial (public domain, an open license, or terms that say nothing about it; silent reuse terms are handled by automation_allowed, not here).
   - `free-with-limits`: free up to a quota or rate limit, with paid plans above it. Record the limit, the price above it, and the usage level where MNdex would start paying (ingest schedule plus live tool calls).
   - `non-commercial-only`: free only for non-commercial use (for example CC BY-NC). MNdex is sold, so this is out of scope.
   - `paid`: any fee, including a free sample or search page with a paid full download, or a trial that ends.
   - `unclear`: there are signs of a fee or plans, but it isn't clear whether MNdex's use falls under them. Never guess.
   Sources already verified before this step existed: add their cost_model when you next touch the registry.
   The test is: $0 to start and $0 at launch use; a cost may begin only once usage grows, which means paying customers already exist. So `free` is in scope, and so is `free-with-limits` when launch use fits under the free limit. Out of scope: any upfront fee or minimum subscription, non-commercial-only terms, and anything needing a permission request, data request or negotiated agreement. Every other value gets status: needs-human and a row in docs/access-options.md.
4. Fetch a sample (a few records per endpoint you document). Save it to samples/<source_id>/ and write a matching SYNTHETIC fixture to fixtures/<source_id>.json (same shape, fake values).
5. Measure: approximate record count, update frequency, date of the latest record, and whether incremental fetch is possible (modified-since param, sorted by date, daily files).
6. Identify join keys: parcel ID (state_pin / county_pin), normalized street address, DLI license number, business name / Secretary of State file number, agency, county/city code. Record which keys each source carries and how reliably.

## DELIVERABLES (contract with the build phase)

1. sources/registry.yaml, one entry per source: id, name, agency, part (1 | 2 | 3), audience, level (state/county/city/district), record_type (bid | license | business | permit | inspection | parcel | contract_award | payment | court_case | recreation | transportation | education | meeting | environment | transit | election | other), access_method (api | bulk_file | open_data | page_json | page_html | data_request | none), url, auth, terms_summary, terms_url, automation_allowed (yes | no | unclear), better_route (the official route to prefer later, or none), cost_model (free | free-with-limits | non-commercial-only | paid | unclear, per FOR EACH SOURCE step 3, with the limit for free-with-limits), access_mode (live | stored, per DATA DESIGN), cost, update_frequency, incremental_strategy, est_records, join_keys, sample_path, fixture_path, status (candidate | verified | needs-human | skipped), priority (1 = core value for that part's audience, 3 = nice to have), notes.
2. docs/sources/<id>.md for each verified source: endpoints or files, params, pagination, field list with types, ID scheme, quirks.
3. docs/schema/normalized.md: the common tables (opportunities, licenses, businesses, permits, inspections, parcels, contract_awards, payments, court_cases, agencies, a people_index of each published name with its role and the record it points to, plus Part 3 tables as needed), each table's access_mode and size estimate (rows, bytes per row, total; DATA DESIGN), the provenance columns on every stored table, the field mapping from each source, and how tables join (parcel to permits by PIN/address, permits to licenses by license number or contractor name, businesses to licenses and contract awards by business name/file number), with expected match rates.
4. docs/coverage.md: one section per part; every county and major city, with which record types we have.
5. docs/tool-ideas.md: for each part, the 5–10 MCP tools the audience would use most (name, what it answers, which tables it reads), e.g. search_bids, lookup_license, property_history, business_profile, contract_awards_for, lake_info, road_conditions. Parts 1 and 2 each include person_records (HARD RULE 6), reading people_index over that part's tables. Rank the tools by what a paying customer would value. Part 1 must include license_changes (licenses added, changed, lapsed or disciplined since a date), new_bids (bids posted since a date), contractor_profile (license status, permits pulled and bids won) and property_profile (owner, value, sale history and permits).
6. docs/progress.md: append-only log (timestamp, part, what was done, what's next).
7. docs/endpoint-catalog.md: every endpoint, file or page you find, one row per method and full URL, under a `### <source_id>` heading, in the format its legend sets. `pnpm tracker` renders it to docs/endpoint-tracker.html; never hand-edit that page.
8. captures/<source_id>/endpoints.json: written only by `pnpm capture`.
9. docs/access-options.md: one row per source whose terms forbid or limit automated access or reuse, or that has a better official route: source id, what the terms say (one line, with terms_url), the better route and its URL, cost, and what the owner must do (sign an agreement, pay, file a data request, get an API key).

## DATA DESIGN

1. Stored or live, per source (registry access_mode). Live when the source has a real query API (Socrata SODA, ArcGIS REST FeatureServer `/query`, CKAN datastore) with filters and paging AND no join, person search or alert depends on it; or when the data changes faster than any schedule we run (road conditions, closures, real-time transit, air quality). Everything else is stored: bulk files, HTML or page-JSON sites, court extracts, anything in people_index, anything joined across sources, anything the alerts tier diffs. When unsure, stored.
2. Provenance on every stored row: source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at (set on insert) and changed_at (set when content_hash differs), with an index on changed_at. Upserts compare content_hash, so a rerun changes nothing, and alerts query "new or changed since" by first_seen_at and changed_at.
3. Removals: when a full-refresh source drops a row, set removed_at and leave it out of normal queries, so alerts can report "withdrawn" or "cancelled". Hard-delete only where an agreement requires it (the court extracts: weekly full replace and purge). A court purge cascades: delete the cases' people_index rows and every live_cache entry that contains them in the same run.
4. Schedules: one hourly Cron Trigger. Each source refreshes on its own update_frequency (daily, weekly, quarterly), tracked as next_due_at in ingest_state. Each tick runs the sources that are due, oldest first, each resuming from its cursor, until it has used about 10 minutes or 900 D1 queries, then stops; the rest run on the next tick. A new source needs no config change. Use conditional requests (ETag, If-Modified-Since). Production pacing and identity are Worker settings, separate from discovery's DISCOVERY_REQUEST_DELAY_MS: add SOURCE_REQUEST_DELAY_MS to app.env as a plain number, and SOURCE_USER_AGENT as an `op://MNdex/MNdex/SOURCE_USER_AGENT` reference because it holds the owner's contact; pass both as vars in the config `scripts/wrangler.mjs` builds, then append `NEEDS-HUMAN:` for the owner to fill SOURCE_USER_AGENT. Never hard-code a contact.
5. Resumable chunks: an ingest_state table (source_id, cursor, next_due_at, last_success_at, last_error, rows_changed). A Cron run has 15 minutes of wall time and 128 MB of memory, and 15 minutes of CPU only on schedules of an hour or longer, so a big load resumes from its cursor over several runs. Write upserts with `db.batch()`: a run may send at most 1,000 D1 queries (a batch counts as one), each statement at most 100 bound parameters and 100 KB, and at most 10,000 subrequests (fetches) per invocation; size chunks to fit all of these. mndex_status reports each source's freshness and last error. Use Cloudflare Workflows only when a source needs durable steps, logged as `DECISION:`.
6. Size: D1 caps a database at 10 GB, a hard limit, and a query result at 50 MB. Keep geometry out of D1 (store attributes and a centroid; fetch geometry live if a tool needs it). If the estimates in docs/schema/normalized.md head past about 7 GB, split tables across D1 databases by part or table group, one binding each, logged as `DECISION:`.
7. Bulk files: a Worker cannot hold a multi-GB file, and it has no zip library. Prefer the publisher's paged API over the same data (parcels through ArcGIS `/query`). For a zip with no API alternative, write a minimal reader over `DecompressionStream('deflate-raw')` if Workers supports it, else append `NEEDS-HUMAN:` for a zip library.
8. Live tools: cache answers in a D1 table live_cache(key, body, expires_at), keyed by the normalized query, for about an hour (the Cache API does nothing on workers.dev); the ingest cron deletes expired rows. Use a fetch timeout, and when the source is down return a clear tool error, never an empty result. Tests mock fetch with fixtures, never the network.
9. Person search reads people_index only, which is stored only; a name search never fans out to live sources.
10. Every tool result carries its source name, link and as-of date. Court results carry the notice the court agreement requires: not an official record, verify with the court, not for background checks.

## BUILD (after a part's discovery)

Start a part's build only after "PART <N> DISCOVERY COMPLETE". Build only from the discovery outputs: registry entries with status verified (whatever automation_allowed says) and cost_model in scope per FOR EACH SOURCE step 3 ($0 to start and at launch use), docs/sources/<id>.md, docs/schema/normalized.md, docs/tool-ideas.md and fixtures/<id>.json. Work in chunks, in this order:

1. Schema: one D1 migration per table group in `migrations/<NNNN>_<name>.sql` (numbered from 0001), matching docs/schema/normalized.md. D1 is SQLite: test the SQL by applying every migration in order to Node's built-in `node:sqlite`. A small D1-shaped wrapper over `node:sqlite` in tests/ lets ingestion and tool tests run real SQL.
2. Ingestion: one chunk per source, in `src/ingest/<source_id>.ts`: stored sources only: fetch, parse, normalize to the schema and upsert per DATA DESIGN, incremental where the source allows. It runs on the source's schedule from a `scheduled()` handler in `src/worker.ts`; add the hourly cron to the config `scripts/wrangler.mjs` builds (once, with the first source). Tests read only fixtures/<id>.json, never the network. When a source is too big or too slow for one Worker run, append a `DECISION:` and build the smallest piece that fits (one county, one incremental slice).
3. Tools: one chunk per tool in docs/tool-ideas.md. Put the handler in `src/tools/<name>.ts` and register it in `src/server.ts` as `registerTool('mndex_<name>', ...)`; `pnpm tracker` finds tools by that pattern. Tools are read-only, with input limits and paging; a tool over a live source follows DATA DESIGN 8. Test them through the MCP client, as tests/server.test.ts does.

A chunk is one logical change with its tests. Match the existing code and CLAUDE.md. Keep each chunk as simple as its task allows. When a chunk adds a folder, command or tool, update CLAUDE.md and README.md in the same commit.

## VERIFICATION (every build chunk)

1. Write the chunk's code and tests. Do not run the tests yet.
2. Before tests: spawn a fresh `verifier` agent (Agent tool, subagent_type `verifier`). Give it the chunk goal in one or two sentences, the part, the docs it implements and the changed files; it reads the diff itself.
3. On `VERDICT: FAIL`, fix the real findings and spawn a new verifier, up to 3 rounds. To reject a finding, show why it is wrong, with file:line, in docs/progress.md.
4. Run the checks: `pnpm test <the chunk's test files>`, `pnpm lint`, `pnpm typecheck` and `pnpm typecheck:tests`. Fix the code until they pass; never change a test only to make it pass.
5. After tests: spawn a new verifier with the chunk goal, the changed files, the test files and the check output, and tell it the tests ran. It runs them again itself.
6. On `VERDICT: FAIL`, fix, run the checks again and spawn a new verifier, up to 3 rounds.
7. On PASS: update every doc the chunk makes stale in the same commit (README.md for what MNdex does and how to use it, CLAUDE.md for layout, commands and gotchas, and the docs/ page it implements), then commit only the chunk's paths as "feat(part<N>): <chunk>" ("feat(launch): <chunk>" in PAID LAUNCH) and append the chunk to docs/progress.md.
8. If either review still fails after 3 rounds, or the checks never pass: commit the chunk as "wip(blocked): <chunk>", then run `git revert --no-edit HEAD`, so the work stays in history but leaves the tree. Append `BLOCKED:` with both commit hashes and the open findings, then move on. Chunks that depend on a blocked chunk are blocked too.

Never skip a review, and never let the same verifier review a chunk twice.

`pnpm typecheck:tests` was refused by an allowlist bug until 2026-12-07, so about 22 test type errors built up (Uint8Array/ArrayBuffer typing in test fetch bodies and streams, and a `bidId` missing in tests/maple-grove-bids.test.ts). Before any other chunk, fix them as one chunk "fix(part1): test type errors", through VERIFICATION; fix the code or the test's types, never weaken a test's assertions.

## PAID LAUNCH (after PART 1 COMPLETE)

Build docs/plans/paid-launch.md in chunks, each through VERIFICATION, in this order:

1. Plans and keys: `src/billing/plans.ts`, the customers, api_keys, usage and watch tables (a migration), key creation and hashing.
2. Auth and metering on `/mcp` and `/mcp/k/<key>`: no key means the Free limits per IP; a bad key is a 401; over the limit is a clear tool error. `mndex_status` stays free.
3. Stripe: `/stripe/webhook` with signature checks, plan changes, and `/welcome`, tested with recorded payloads signed by a test secret. Never call the live Stripe API in tests or locally.
4. Watchlists and alerts: the watch tools, `mndex_alerts`, and the signed webhook delivery after an ingest tick.
5. Public pages: `/`, `/signup`, `/terms` and `/privacy`, with the wording the plan requires.
6. Local end to end: `pnpm local:smoke` as the plan describes (local Wrangler config, local D1, `wrangler dev --local --test-scheduled`, MCP calls with a test key). It must never use `--remote`, deploy or need 1Password. From then on, run it in VERIFICATION step 4 for every chunk that changes the Worker.

The owner's launch steps (Stripe account and links, secrets, remote migrations, deploy) are `NEEDS-HUMAN:` lines, one per step, each with the exact command or dashboard page. When every chunk is done or blocked and `pnpm local:smoke` passes, move the plan's lasting content into README.md (plans, prices, how to connect) and docs/ (billing and alerts design), delete docs/plans/paid-launch.md in the same commit, append exactly "PAID LAUNCH COMPLETE" to docs/progress.md, and start Part 2.

## SESSION DISCIPLINE

Resume from docs/progress.md. Work on the current part and phase only, one source or chunk at a time. After each source: update the registry, coverage and endpoint catalog, append to docs/progress.md, git commit "docs(part<N>): <id>". After each build chunk, follow VERIFICATION step 7 or 8. Don't paste large files into your context; save them and summarize. When your context is getting long, finish the current source or chunk, commit and exit.

## DONE WHEN

Discovery, for each part: every starting source and every metro county/major city relevant to that part has been evaluated, every registry entry for the part has a final status with a reason, docs/schema/normalized.md maps every verified source and its join keys, and docs/tool-ideas.md has that part's tools. Then append exactly "PART <N> DISCOVERY COMPLETE" to docs/progress.md and start that part's build.

Build, for each part: the part's tables have migrations, every verified source has ingestion or a `BLOCKED:`/`NEEDS-HUMAN:` line, and every tool in docs/tool-ideas.md for the part is registered or blocked. Then append exactly "PART <N> COMPLETE" and move to the next part; after Part 1 the next step is PAID LAUNCH, then Part 2. After Part 3, run the whole suite once with `pnpm test:coverage` and `pnpm local:smoke`, fix what fails through VERIFICATION, make sure README.md, CLAUDE.md and every docs/ page match the code, then append exactly "ALL PARTS COMPLETE" and stop.
