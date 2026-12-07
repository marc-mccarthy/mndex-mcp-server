# MNdex

Created: 2026-11-29 · Last updated: 2026-12-07

Minnesota public records as an MCP server for Claude and other MCP clients.

MNdex gathers official Minnesota state and local public data into its own database each night and
answers questions about it through MCP tools. It is built in three parts:

1. **Contractors and trades**: bids, contractor licenses, building permits, parcels, inspections.
2. **Minnesota businesses**: business filings, professional licenses, state contract awards and vendor
   payments, business permits.
3. **All things Minnesota**: lakes and parks, roads, schools, public meetings, environment, transit,
   elections.

## Status

All three parts and the paid launch are built. Sources that wait on the owner (a free key, a form or
permission) are listed in `docs/access-options.md`. The database tables are in `migrations/`, described
in `docs/schema/normalized.md`, and the tools in `docs/tool-ideas.md`. An hourly Cron Trigger loads
each stored source on its own schedule; live sources are asked at call time. `pnpm discover` runs discovery and then the build for each part unattended, from
`docs/discovery-prompt.md`, and logs to `docs/progress.md`. Every code chunk is reviewed by a Sonnet
verifier before its tests run and by another after. Lines starting with `DECISION:`, `NEEDS-HUMAN:` or
`BLOCKED:` in `docs/progress.md` are what it left for you to review. `pnpm tracker` shows every endpoint found and how far each has got. The
server has twenty-five read tools (the account tools are under Use): `mndex_status` reports the version, whether the database answers, and how
fresh each source is; `mndex_new_bids` lists bids and RFPs first seen since a date, filtered by agency,
county, city, category, type or keyword; `mndex_search_bids` searches open and past bids by those filters
plus status, due-date window and bid number; `mndex_license_changes` lists DLI licenses added, changed,
lapsed, revoked, suspended, flagged for enforcement or dropped since a date, filtered by kind of change, new
status, license type, subtype, city or ZIP; `mndex_contractor_profile` shows one contractor, by license number
or name: license status and history, permits pulled, awards won and bids placed, with name matches marked as
possible matches; `mndex_property_profile` shows one property, by parcel id or street address and city: owner
and taxpayer, value and tax, building, sale history, permits, inspections, business and rental licenses and MPCA
environmental sites, with address matches marked as
possible matches; `mndex_new_permits` lists building permits issued or applied for since a date, filtered by
city, county, type, keyword, status, valuation, contractor name or license number; `mndex_lookup_license`
finds a DLI license by number, or license holders by name, license type, status or city, with name matches
marked as possible matches; `mndex_contract_awards_for` lists contract awards newest first, with every bid
and the solicitation, filtered by agency, awardee or bidder name, title words and award dates;
`mndex_person_records` lists every record where a name appears in its published role (parcel owner or
taxpayer, license holder, permit party, awardee, bidder, food facility, business licensee or DBA, license owner,
officer, applicant or card holder, health facility administrator, state contract or payment payee, or environmental
site), as possible matches, trying state payee names with the last word first too; `mndex_inspection_history`
lists Minneapolis food inspections newest first, with score and every violation, by facility name, food
license number, address or parcel id; `mndex_business_profile` shows one business by name: city and state business
licenses with their published owners, officers and contacts, state contracts and bid awards, state payments by
budget year, DLI licenses, MPCA environmental sites and permits pulled, all as possible matches;
`mndex_state_contracts` lists state agency contracts by payee name (as possible matches), agency, contract type,
amount and start or end dates, newest first or ending soonest to find contracts coming up for re-bid;
`mndex_new_business_licenses` lists city and state business licenses issued, applied for, new or changed since a
date, filtered by city, county, category, type or status, with their published owners and contacts;
`mndex_search_business_licenses` finds business licenses by licensee, DBA or contact name (as possible matches),
license number, address, parcel id, city, county, category, type or status, active ones first;
`mndex_vendor_payments` lists what the state paid each payee in a budget year, biggest first or latest year first,
by payee name (as possible matches), year or minimum amount; `mndex_environmental_sites` finds MPCA sites (air,
stormwater, tanks, leak sites, cleanups) by name or address (as possible matches), parcel id, city, county, program
or active flag; `mndex_rental_licenses` lists city rental licenses, most units first, by owner or contact name (as
possible matches), address, parcel id, city, county, minimum units or status, each with the parcel's owner,
taxpayer and market value; `mndex_upcoming_meetings` lists public meetings from a date onward, soonest first:
legislative committee hearings with their bills, county and city board agendas and minutes, and state board
meetings and hearings from the State Register, by board or committee name, title or agenda words, dates, chamber,
county or city; `mndex_bill_hearings` shows when and where a bill (HF or SF number) is on a committee agenda,
earliest first, by session year or from a date; `mndex_road_conditions` asks Minnesota 511 live (answers kept a
minute) for closures, crashes, winter driving conditions, construction and weight or length limits, most severe
first, by road, words such as a city name, or a point and radius; `mndex_road_construction` reads MnDOT's work zone
feed live (answers kept 15 minutes), soonest start first, by road, words, status, dates or a point and radius, with
direction, mileposts and lane impact; `mndex_school_info` finds public and nonpublic schools live from the
Department of Education's school locations (answers kept a day) by name, city, county, district, type or a point
and radius, with each public school's NCES enrollment by grade and race, teachers and lunch eligibility, and for a
point the district and attendance-area schools that serve it; `mndex_transit_departures` gives the next departures
and alerts at a Twin Cities transit stop from Metro Transit's NexTrip (answers kept 30 seconds), by stop number and
optional route; `mndex_impaired_waters` tells whether a lake or stream is on the MPCA's 2024 impaired waters list
(asked live, answers kept a day), by name, county, lake id or impairment, with each pollutant, the year it was first
listed and the use it harms, and MPCA's disclaimer. Each record comes with its source name, link and as-of date.

## Use

The Worker's home page (`/`) lists the plans, every data source with its as-of date, and how to connect from
claude.ai, Claude Code and Claude Desktop. `/signup` takes an email and shows a Free API key once (3 signups a day
per IP), with Subscribe links that upgrade that key. `/billing` (also a form on the home page) takes a pasted API key:
a paying customer goes to Stripe's billing portal to change or cancel the plan, and a Free one gets Subscribe links
for that key. `/terms` and `/privacy` hold the terms and what is stored.

| Plan     | Price       | Tool calls per day | Watch items | API keys |
| -------- | ----------- | ------------------ | ----------- | -------- |
| Free     | $0          | 25                 | 0           | 1        |
| Pro      | $29 a month | 2,000              | 250         | 1        |
| Business | $99 a month | 20,000             | 2,500       | 5        |

To connect from claude.ai, add the custom connector (Settings → Connectors)
`https://mndex-mcp-server.theory-of-mars.workers.dev/oauth/mcp` and sign in on the MNdex page it opens by pasting
your MNdex API key (no key yet: `/signup`). The connection then runs on that key's account and plan, and stays
signed in while it is used at least once every 30 days, for a year at most.

A client that cannot sign in uses the server's `/mcp` URL over Streamable HTTP. Without a key it allows the Free
plan's 25 tool calls a day per IP. With an API key, send `Authorization: Bearer <key>` or use `/mcp/k/<key>` as the
connector URL, and the key's plan sets the daily limit. `mndex_status` is never counted. Over the limit, a tool
answers with an error that names the limit and the reset time (midnight UTC).

Pro and Business are paid through Stripe Payment Links (`PRO_PAYMENT_LINK` and `BUSINESS_PAYMENT_LINK` in
`app.env`; while empty, the pages say checkout opens soon). After checkout, `/welcome` shows a new customer's API key once,
with the connector URL, after they press "Show my API key"; an existing customer who upgrades keeps their key. Stripe
tells MNdex about plan changes, including those made in the billing portal, through `/stripe/webhook`, and an ended
or unpaid subscription drops back to Free.

Pro (250 items) and Business (2,500 items) can watch records with `mndex_watch_add`: a DLI license number, a
contractor name, a parcel by statewide PIN, or a saved search for new bids or new permits by words, county or city.
`mndex_alerts` then lists what changed for each item since the last call (license events, new or changed permits,
parcel changes, contract awards, new matching bids and permits), up to the last finished hourly ingest run.
`mndex_watch_list` and `mndex_watch_remove` manage the list. `mndex_alert_webhook` sets an HTTPS URL that receives
the same alerts as a POST after each ingest run, signed with a secret shown once: the `MNdex-Signature` header is
`t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`. `mndex_alert_email` sets an address that gets the same
alerts as one email digest at most once a day (once the server's email sending is switched on).

How billing, metering and alerts work, and the owner's launch steps, are in `docs/billing.md`.

## Develop

Needs Node 26, pnpm and the 1Password CLI (`op`). Commands, layout and test rules are in
`CLAUDE.md`.

```sh
pnpm install
pnpm test
pnpm local:smoke
pnpm worker:dev
```

`pnpm local:smoke` runs the whole Worker on your machine with no Cloudflare account and no 1Password: a local
database in a temporary folder, a Pro and a Free test key, one ingest run that fetches nothing, and checks of the
home page, a bad key, the `/oauth/mcp` metadata, its 401 challenge, a client registration, Client ID Metadata
Document support and an unreachable metadata document, the tool list, a Free call, a call over the daily limit, and a watch item and its alert. Run it
before every deploy.

### Deploy

Pushing to `main` deploys through CI: after the build job passes, the deploy job applies any new D1 migrations to the
production database, deploys the Worker with its Stripe secrets, waits a few seconds and runs `pnpm prod:smoke`
against production (home page, a bad key is a 401, the `/oauth/mcp` metadata and its 401 challenge, the tool list
and an `mndex_status` call, with no API key). A
failed migration stops the deploy.

CI needs:

- Repository secret `OP_SERVICE_ACCOUNT_TOKEN`: a 1Password service account with read access to the `MNdex` vault.
- Repository variable `MCP_URL`: the production `/mcp` URL. The deploy job refuses to run while it is empty.
- Every field `app.env` names in the `MNdex` 1Password item, including `CLOUDFLARE_API_TOKEN` (Workers and D1 edit),
  `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`. The two Stripe fields may stay empty until Stripe is set up, but
  they must exist, because `op run` fails on a missing field. An empty secret is not uploaded.

`pnpm worker:deploy` still deploys from your machine the same way, migrations first, and asks no confirmation.

## License

MIT
