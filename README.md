# MNdex

Created: 2026-11-29 · Last updated: 2026-12-31

Minnesota public records as an MCP server for Claude and other MCP clients. MNdex loads official state and local
public data into its own database on a schedule and answers questions about it through MCP tools: contractors
and trades (bids, licenses, permits, parcels, inspections), Minnesota businesses (business licenses, state
contracts and payments), and all things Minnesota (meetings, roads, schools, transit, water quality).

Production: `https://mndex-mcp-server.mccorlabs.com` (home page with plans, sources and their as-of
dates). Open work is in `TODO.md`; sources that wait on a free key, a form or permission are in
`docs/access-options.md`.

## Use

### Plans

| Plan     | Price       | Tool calls per day | Watch items | API keys |
| -------- | ----------- | ------------------ | ----------- | -------- |
| Free     | $0          | 25                 | 0           | 1        |
| Pro      | $29 a month | 2,000              | 250         | 1        |
| Business | $99 a month | 20,000             | 2,500       | 5        |

Get a Free key at `/signup`. Upgrade or manage a plan at `/billing` (paste your key). Over the daily limit a tool
answers with the limit and the reset time (midnight UTC). `mndex_status` is never counted.

### Connect

| Client                      | How                                                                                                                                                                                                                                |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| claude.ai or Claude Desktop | Settings → Connectors → Add custom connector, URL `https://mndex-mcp-server.mccorlabs.com/oauth/mcp`, then sign in on the MNdex page by pasting your API key. Stays signed in while used at least every 30 days, for up to a year. |
| Claude Code (sign in)       | `claude mcp add --scope user --transport http mndex https://mndex-mcp-server.mccorlabs.com/oauth/mcp`, then run `/mcp` in Claude Code to sign in. User-global install: works in every folder.                                      |
| Claude Code (key)           | `claude mcp add --scope user --transport http mndex https://mndex-mcp-server.mccorlabs.com/mcp --header "Authorization: Bearer <your key>"`. User-global install: works in every folder.                                           |
| Any other MCP client        | Streamable HTTP at `/mcp` with `Authorization: Bearer <key>`, or `/mcp/k/<key>` as the URL when the client cannot send headers. With no key, `/mcp` gives the Free limits per IP.                                                  |

### Tools

Every record comes with its source name, link and as-of date. Name matches are marked as possible matches. City and
county names match however they are written (St. Paul, St Paul or Saint Paul). An answer with no records says which of
its sources have not finished loading, are partway through a pass or failed on their last run.

| Tool                                                                                                                         | Answers                                                                                                |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `mndex_status`                                                                                                               | Version, database health, and each source's last load, pass, next load, skips and last error           |
| `mndex_new_bids`, `mndex_search_bids`                                                                                        | Bids and RFPs: new since a date (open ones unless asked), or searched by agency, place, words, status  |
| `mndex_contract_awards_for`, `mndex_state_contracts`, `mndex_vendor_payments`                                                | Who won contracts, state agency contracts, and what the state paid each payee                          |
| `mndex_license_changes`, `mndex_lookup_license`                                                                              | DLI contractor licenses: added, changed, lapsed or disciplined since a date; look up by number or name |
| `mndex_contractor_profile`, `mndex_business_profile`                                                                         | One contractor or business: licenses, permits, awards, bids, payments, environmental sites             |
| `mndex_property_profile`, `mndex_new_permits`, `mndex_rental_licenses`                                                       | One property (owner, value, sales, permits, inspections), new building permits, rental licenses        |
| `mndex_new_business_licenses`, `mndex_search_business_licenses`                                                              | City and state business licenses with their published owners and contacts                              |
| `mndex_person_records`                                                                                                       | Every record where a name appears in its published role                                                |
| `mndex_inspection_history`, `mndex_environmental_sites`                                                                      | Minneapolis food inspections; MPCA sites (air, tanks, leaks, cleanups)                                 |
| `mndex_upcoming_meetings`, `mndex_bill_hearings`                                                                             | Public meetings and agendas; when a bill is heard                                                      |
| `mndex_road_conditions`, `mndex_road_construction`, `mndex_school_info`, `mndex_transit_departures`, `mndex_impaired_waters` | Live: 511 road conditions, MnDOT work zones, schools, Metro Transit departures, impaired waters        |

### Watchlists and alerts (Pro and Business)

`mndex_watch_add` watches a license number, contractor name, parcel PIN, or a saved bid or permit search;
`mndex_watch_list` and `mndex_watch_remove` manage the list. `mndex_alerts` lists what changed since you last
asked. `mndex_alert_webhook` sends the same alerts to your HTTPS URL after each scheduled load, signed with
`MNdex-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`. `mndex_alert_email` sends one email
digest a day (once the server's email sending is switched on). Billing, metering and alert details are in
`docs/billing.md`; `/terms` and `/privacy` are on the site.

## Run in production

### Deploy

Everything merged to `main` goes to production. Pull requests run lint, type checks and tests. Each push to `main`
applies new D1 migrations (a failed migration stops the deploy), deploys the Worker with its Stripe secrets, and runs
the smoke test (`scripts/prod-smoke.mjs`, up to 12 tries). A failed run emails whoever merged. `pnpm deploy:prod` does
the same from your Mac (one Touch ID for 1Password).

- Redeploy `main` (for example after changing a value in 1Password): GitHub → Actions → Deploy → Run workflow on
  `main`, or run `pnpm deploy:prod`. Never re-run an old run: it deploys the old commit it ran on.
- Roll back: Cloudflare dashboard → Workers & Pages → `mndex-mcp-server` → Deployments → Rollback. A rollback
  changes the code only, never the D1 schema, so migrations must only add tables and columns.

### Dev copy

The dev copy is a separate Worker, `mndex-mcp-server-dev`, at
`https://dev.mndex-mcp-server.mccorlabs.com/mcp`, with its own D1, KV and Durable Object, and the same
sign-in as production. Its settings are the `MNdex MCP Server Dev` item, read through `app.dev.env` (same keys as
`app.prod.env`). A merge to `develop` deploys the dev copy the same way and smoke-tests it at the repository variable
`DEV_MCP_URL`. A merge to `main` deploys production. Feature branches open pull requests into `develop`, which
only run the checks, and only `develop` merges into `main`.
`pnpm deploy:dev` deploys it from your Mac.

### Check health

You hear about problems by email, through GitHub:

- A merge that fails its checks, deploy or smoke test: GitHub emails whoever merged.
- Everything else: the `Production check` workflow runs every morning (13:17 UTC). It runs the smoke
  test, checks that the weekly load finished in the last 8 days, and reads every source's last load. While anything
  is wrong, one issue
  labelled `production-check` stays open and assigned to you; it is updated, and emails you, only when the list of
  problems changes, and it closes itself when every check passes again. Actions → Production check → Run workflow runs it now.

By hand:

- `pnpm health:prod <file>`: the daily check, with its report written to `<file>`.
- `pnpm smoke:prod` (`pnpm smoke:dev` for the dev copy): home page, a bad key is a 401,
  the OAuth metadata and challenge, the tool list and `mndex_status`. No key needed.
- `mndex_status` from any client: when the last scheduled load finished, and each source's last successful load, whether
  it is partway through a pass, next due time, skipped records and last error. The home page shows each source's as-of date.

### Logs

- Live: `pnpm logs:prod`, or `pnpm logs:dev` for the dev copy (streams the Worker's requests and `console.error`
  lines; Touch ID for 1Password).
- History: Cloudflare dashboard → Workers & Pages → `mndex-mcp-server` → Logs (Workers Logs are kept).

### The scheduled load

The Cron Trigger is set by `CRON_SCHEDULE` in each 1Password item: weekly, Mondays at 09:00 UTC (`0 9 * * 1`), on both
copies, because D1 bills every row a load writes (1 USD per million past 50 million a month). A shorter schedule
loads fresher data and writes more rows. Each run hands the tick to a Durable Object restricted to the United States, so the sources
are always fetched from US data centers (a tick that ran in Singapore or Paris was refused or timed out by several city
sites); a tick may use up to 5 minutes of CPU. Each tick logs the data center it ran in. Each tick loads the sources that are due, oldest first, for at most 10 minutes and
850 database queries; a big source resumes from its saved cursor on the next tick, after the due sources that are not
mid-load (refreshes and their retries), and takes turns with the other unfinished loads, including one whose last
run failed. After a change to how names and
addresses are normalized, stored rows are brought up to the new rules at the end of each tick; until that is done, the
sources stop 2 minutes and 200 queries early, and it gets at least one page of rows each tick even when a source runs
long (unless the tick is already 13 minutes in). Each source then waits its own
interval (daily to quarterly). A source that fails waits 6 hours (or its interval, if shorter) before
the next try, and a site that blocks MNdex is never worked around. Each source is set to that wait before it starts,
so one that crashes a tick, or whose result cannot be saved, also waits instead of blocking every later tick. When
the database says it is overloaded, the load waits 10, 20, then 40 seconds and tries again (a source's last write may
still start a retry up to 12 minutes into the tick, and so may its saved status); if it is still overloaded, that
source fails. If a source's result or error cannot be saved, the tick starts no more sources but
still marks itself finished and sends alerts. The bulk-file, parcel-layer, permit-report and
Accela-search loaders (DLI licenses, both parcel layers, health facilities, Anoka County, Connex, Bloomington,
Burnsville, Moorhead and Rochester permits, Maplewood, Roseville and Rochester Accela) skip and count a record they
cannot read, while every other loader still fails its source on one; `mndex_status` shows each source's skip count
with the first reason, and its last error.

### Settings and secrets

Every setting lives in the `MNdex MCP Server` 1Password vault: production's in the `MNdex MCP Server Prod` item, which
`app.prod.env` points at, and those of the dev copy and `pnpm deploy:local` in `MNdex MCP Server Dev`, which
`app.dev.env` points at. To change one, edit the item and deploy again. CI reads the items through the "MNdex MCP
Server" service account (repository secret `OP_SERVICE_ACCOUNT_TOKEN`) and checks production at the repository variable
`MCP_URL` and the dev copy at `DEV_MCP_URL`. The Stripe secrets may stay empty until Stripe is set up; an empty secret is never uploaded.

## Develop locally

Needs Node 26 and pnpm. 1Password (`op`) is needed only for the commands marked below. Every command and the gotchas
are in `AGENTS.md`.

```sh
pnpm install
pnpm test tests/<file>.test.ts   # tests for the files you changed
pnpm test:coverage               # whole suite, must stay at 100% coverage
pnpm lint && pnpm typecheck && pnpm typecheck:tests
```

| Command                | What it does                                                                                                                                                                                                                                                                                                                                                         | Data                                                                                                           | Needs                    |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `pnpm local:smoke`     | Runs the whole Worker locally and checks pages, keys, limits, OAuth, a watch item and its alert. Run before every deploy.                                                                                                                                                                                                                                            | Throwaway local database with test keys                                                                        | Nothing                  |
| `pnpm local:live`      | Runs every loader once against the real live sites into a local database, then prints each source's result and each table's size. Slow (about 2 hours) and polite (1 request per second per site). `--only <id,id>` runs just those sources into `.wrangler/local-live-only/`, which `local:serve` does not serve; each run first deletes its folder's earlier copy. | Local copy, kept in `.wrangler/local-live/`                                                                    | Nothing                  |
| `pnpm local:serve`     | Serves the data `local:live` loaded at `http://127.0.0.1:8787/mcp`, with the ingest off (`MNDEX_INGEST=off`), so it never fetches the live sites. Connect with `claude mcp add --transport http mndex-local http://127.0.0.1:8787/mcp`.                                                                                                                              | The local copy                                                                                                 | A `local:live` run first |
| `pnpm local:prod-data` | Runs your local code against the **production** database at `http://127.0.0.1:8788/mcp`. The scheduled load cannot run here: there is no Cron Trigger, and `MNDEX_INGEST=off` makes a scheduled tick (even one fired through `/cdn-cgi/local/scheduled`) load nothing.                                                                                               | **Production**: anything a call writes (usage counts, signups, keys, watch items) is real and cannot be undone | 1Password                |
| `pnpm deploy:local`    | Applies `migrations/` to a local database, then runs the Worker locally with the dev copy's settings from 1Password.                                                                                                                                                                                                                                                 | Migrated local database, no data                                                                               | 1Password                |

Source discovery tools: `pnpm discover` runs the unattended discovery and build sessions from
`docs/discovery-prompt.md`, `pnpm capture` records a source's endpoints, and `pnpm tracker` shows every endpoint
found (`docs/endpoint-tracker.html`).

### Eval suite

`evals/questions.json` holds about 220 questions a customer might ask, each with the tool call that answers it and
what the answer should contain. `pnpm eval` runs them all, one at a time, and writes every answer with a pass or
fail for its checks to a results file, so a reviewer can read the answers. Against the local copy, start
`pnpm local:serve`, sign up at `http://127.0.0.1:8787/signup` and copy the key, then make that customer Business
(the Free plan allows 25 calls a day):

```sh
pnpm exec wrangler d1 execute DB --local --persist-to .wrangler/local-live --config .wrangler/local-serve.wrangler.json \
  --command "UPDATE customers SET plan='business' WHERE email='<your email>'"
MCP_URL=http://127.0.0.1:8787/mcp EVAL_API_KEY=<key> pnpm eval evals/questions.json evals/results/local.json
```

Against production, take the key from the `OWNER_API_KEY` field of the `MNdex MCP Server Prod` 1Password item:

```sh
MCP_URL=https://mndex-mcp-server.mccorlabs.com/mcp EVAL_API_KEY="$(op read 'op://MNdex MCP Server/MNdex MCP Server Prod/OWNER_API_KEY')" \
  pnpm eval evals/questions.json evals/results/production.json
```

Results go in `evals/results/`, with a summary (passed and failed, by tool and by kind) at the top.

## License

MIT
