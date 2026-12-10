# RTVision Connex

Created: 2026-12-06 · Last updated: 2026-12-10

Connex (<https://connex.rtvision.com/>) is the public contract board of RTVision's OneOffice, the construction
management system many Minnesota county highway departments and cities use (United Cloud Computing Solutions,
Inc., Little Falls, MN). It lists upcoming, out-for-bid and awarded road, bridge and utility contracts. Each
agency also runs its own OneOffice site (`<code>.app.rtvision.com`) whose public tables hold the awarded
contractor, plan holders and bid tab. Registry entry: `connex`.

## Terms

- `https://connex.rtvision.com/api/auth/terms` (the terms users accept on sign-up), "DISCLAIMER AND WAIVER OF
  LIABILITY": "BY USING CONNEX, YOU AGREE AS FOLLOWS: YOU EXPRESSLY ASSUME ALL RISK ASSOCIATED WITH THE USE OF
  THIS SERVICE." and "THE UCCS CONNEX SERVICE IS PROVIDED AS-IS, WITH ALL FAULTS." Governed by Minnesota law,
  venue Morrison County. No clause on bots, scraping, reuse or republishing.
- No `robots.txt`: 404 on `connex.rtvision.com`, and the OneOffice sites return their app page for it.
- Plain HTTP works on every endpoint below; no bot check.

Result: `automation_allowed: unclear` (no reuse grant; the records belong to the public agencies),
`status: verified`, priority 1: the only route found to Scott and Carver County construction bids, plus 112
other Minnesota agencies, with awardees.

## Endpoints

Connex (`https://connex.rtvision.com`):

| Endpoint                                                | Use                                                    |
| ------------------------------------------------------- | ------------------------------------------------------ |
| `QUERY` or `GET /api/contract/list-out-for-bid?limit=&offset=` | Contracts open for bids, all states     |
| `QUERY` or `GET /api/contract/list-upcoming?limit=&offset=`    | Contracts planned, not yet advertised   |
| `QUERY` or `GET /api/contract/list-awarded?limit=&offset=`     | Awarded contracts since 2007            |
| `GET /api/contract/<id>`                                | One contract: ad text, dates, major items, owner       |
| `QUERY /api/option/agency?limit=&offset=`               | Agency names and ids                                   |
| `GET /api/auth/terms`                                   | Terms text (HTML)                                      |
| `GET /contract/<out-for-bid\|awarded\|upcoming>/<id>`   | Contract page (Nuxt, server-rendered)                  |

The list calls use the HTTP `QUERY` method with a JSON body: `{"includeNullGeometry":true,"dbe":false,
"sortColumn":"bidOpening"|"award","bbox":{xmin,ymin,xmax,ymax}}` (Web Mercator). Leave out `bbox` for every
contract. `limit` and `offset` page the list; `limit=6000` returned all 5,595 awarded rows at once (4.6 MB with
geometry). `sortDirection` is ignored: rows come oldest first with null dates last. `meta.totalRows` gives the
count. Filter to `state == "Minnesota"` client-side; no state filter was found. A plain `GET` on the same list
paths, with no body, returns the same full lists (27, 320 and 5,595 rows on 2026-12-06); `POST` answers 404.
Ingestion uses `GET`, since it is not known whether a Worker's `fetch` can send `QUERY`.

OneOffice, per agency (`https://<appSite.fqdn>`, for example `mn-ci-bloomington.app.rtvision.com`), keyed by
`appUid` from `/api/contract/<id>`:

| Endpoint                                                               | Use                                         |
| ---------------------------------------------------------------------- | ------------------------------------------- |
| `GET /api/table/construction/public:contract/<appUid>`                 | Contract with `contractor_id`, target dates |
| `GET /api/table/core/formSelect:organization/<contractor_id>`          | Awarded contractor name and address         |
| `QUERY /api/table/construction/plan-holder`                            | Plan holders, body `{"include":["contractor"],"where":{"contract_id":<appUid>}}` |
| `QUERY /api/table/construction/public:bid-tab`                         | Bid tab flags, body `{"where":{"contract_id":<appUid>}}` |
| `QUERY /api/table/construction/ad-for-bid`, `.../addendum`, `.../project` | Ad, addenda, projects for the contract   |

## Fields

List rows: `id` (Connex contract id, the key), `name`, `number` (agency contract number), `agency`
(`"<name>, MN"`), `state`, `appSite`, `geometry` (MultiLineString in Web Mercator, often null), and per list
`bidOpening` (ISO UTC), `workTypes`, `type`, `bidStatus` (out-for-bid) or `award` and `completion` (dates,
awarded).

Detail (`/api/contract/<id>`, wrapped in `{"data": ..., "meta": ...}`; an unknown id answers 404 with `data:
null`): `number`, `name`, `projects` (state aid or county project numbers such as
`SAP 010-611-023` or `CP 001-090-050`), `bidOpening`, `award`, `start`, `constructionStart`,
`constructionEnd`, `description`, `constructionLocation`, `city`, `highestFunding` (Local, State, Federal),
`type` (`{id, name}`), `workTypes` (`[{workType: {id, name}}]`), `dbe`, `majorItems` (item code, description,
unit, quantity), `abbreviatedText` (the ad for bid), `fullAdUrl`, owner and engineer name, address (`{line1,
line2, city, state, zipCode, country}`), phone and email (the agency's engineer), `contractorId` (Connex
contractor id), `appUid`, `appSite.fqdn`, `releaseToPublic`.

OneOffice: the organization `name` holds the awarded contractor with its address in brackets (`C.S. McCrossan
Construction, Inc. [7865 Jefferson Highway, Maple Grove MN 55369]`). Plan holders give each company's `name`
plus contact emails and phones; the Connex page shows only the company names. The bid tab row has
`publish_bids` (`no` on the contract checked), `publish_estimate` and `publish_abstract`; bid amounts were not
seen and may appear only when an agency publishes them.

## Size and freshness

On 2026-12-06: 27 out for bid (24 Minnesota), 320 upcoming, 5,595 awarded (5,416 Minnesota) from 114
Minnesota agencies, about 450 Minnesota awards a year since 2021. Metro and large-city agencies with awards:
Scott County 73, Carver 45, Hennepin 69, Ramsey 39, Dakota 21, Anoka 15, Rochester 359, Duluth 134,
Bloomington 70, Lakeville 67, Roseville 64, Burnsville 37, Brooklyn Park 33, Eagan 22, Minneapolis 22, and
others. Incremental: the out-for-bid and upcoming lists daily (small); the awarded list daily, new or changed
ids only; detail and OneOffice calls for new ids.

## Ingestion

`src/ingest/connex.ts`, daily. Each tick reads the three lists (Minnesota rows; a contract on two lists counts
as its later stage), marks contracts gone from every list removed and awards gone from the awarded list removed,
then fetches the detail of each contract that is new, came back, is out for bid, or whose list name, number,
bid opening or award date moved, plus recent awards (90 days) still without an awardee. Open bids go first,
then upcoming, then awards newest first, at most 400 contracts a tick; the pass resumes on the next tick. Awarded
contracts add two OneOffice calls for the awardee. A contract whose detail answers 404 is stored from its list
row. The awardee is read only from RTVision's hosted sites (`<code>.app.rtvision.com`); a contract on a consultant's
own OneOffice (contract 14204 names `oneoffice.wsbeng.com`, WSB's, which resolves to WSB's network and timed out on
2026-12-07), or on any other host, is stored with no awardee and counted in `rows_skipped`, and that host is never
asked. Upcoming contracts are stored with status `unknown` (`status_raw` `upcoming`).

Location: `city_name` is the detail's `city` without a leading "City of" (contract 71612 gives "City of St. Louis
Park"), else the city of a `City of <name>` agency. `county_fips` is the
county of a `<name> County` agency (`src/ingest/counties.ts`, all 87 counties), or of a city agency listed in
`CITY_AGENCY_COUNTY` in `src/ingest/connex.ts` (the 13 cities named under Size and freshness and seen locally,
plus St. Louis Park, Coon Rapids, Grand Rapids, Maple Grove, Marshall, New Ulm, Robbinsdale and St. Paul, each in one
county). Other city agencies, Northfield (Rice and Dakota) and consultants (`wsb-consultant`) get no county. Migration
`0019_bid_locations.sql` filled bids stored before this, `0022_connex_city_names.sql` dropped "City of" from
stored cities and filled St. Louis Park's county, and `0025_connex_city_counties.sql` filled the seven cities added
after (awarded contracts are not re-read).

## Quirks

- The awarded list has no awardee; it needs two OneOffice calls per contract.
- Owner and engineer contacts are the agency's published staff contacts. Plan-holder contact emails and phones
  are in the API but not shown on the page; see the DECISION in `docs/progress.md`.
- The awardee's ref (`awardee_ref`, and `connex:<ref>` as its people_index `shared_key`) is the organization's
  `connex_id`, else the detail's `contractorId`. OneOffice gives `0` for a contractor not linked to Connex, so
  only a positive id is kept. Before 2026-12-08, `0` was kept and 8 different contractors shared `connex:0`;
  migration `0018_connex_no_ref.sql` clears it.
- Ohio, North Dakota and other states share the lists.
- Bidding itself (bidVAULT) and plan downloads need a Connex account; MNdex never signs up.
