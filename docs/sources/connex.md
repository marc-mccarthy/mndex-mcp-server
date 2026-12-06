# RTVision Connex

Created: 2026-12-06 · Last updated: 2026-12-06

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
| `QUERY /api/contract/list-out-for-bid?limit=&offset=`   | Contracts open for bids, all states                    |
| `QUERY /api/contract/list-upcoming?limit=&offset=`      | Contracts planned, not yet advertised                  |
| `QUERY /api/contract/list-awarded?limit=&offset=`       | Awarded contracts since 2007                           |
| `GET /api/contract/<id>`                                | One contract: ad text, dates, major items, owner       |
| `QUERY /api/option/agency?limit=&offset=`               | Agency names and ids                                   |
| `GET /api/auth/terms`                                   | Terms text (HTML)                                      |
| `GET /contract/<out-for-bid\|awarded\|upcoming>/<id>`   | Contract page (Nuxt, server-rendered)                  |

The list calls use the HTTP `QUERY` method with a JSON body: `{"includeNullGeometry":true,"dbe":false,
"sortColumn":"bidOpening"|"award","bbox":{xmin,ymin,xmax,ymax}}` (Web Mercator). Leave out `bbox` for every
contract. `limit` and `offset` page the list; `limit=6000` returned all 5,595 awarded rows at once (4.6 MB with
geometry). `sortDirection` is ignored: rows come oldest first with null dates last. `meta.totalRows` gives the
count. Filter to `state == "Minnesota"` client-side; no state filter was found.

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

Detail (`/api/contract/<id>`): `number`, `name`, `projects` (state aid or county project numbers such as
`SAP 010-611-023` or `CP 001-090-050`), `bidOpening`, `award`, `start`, `constructionStart`,
`constructionEnd`, `description`, `constructionLocation`, `city`, `highestFunding` (Local, State, Federal),
`type`, `workTypes`, `dbe`, `majorItems` (item code, description, unit, quantity), `abbreviatedText` (the ad
for bid), owner and engineer name, address, phone and email (the agency's engineer), `contractorId` (Connex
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

## Quirks

- The awarded list has no awardee; it needs two OneOffice calls per contract.
- Owner and engineer contacts are the agency's published staff contacts. Plan-holder contact emails and phones
  are in the API but not shown on the page; see the DECISION in `docs/progress.md`.
- Ohio, North Dakota and other states share the lists.
- Bidding itself (bidVAULT) and plan downloads need a Connex account; MNdex never signs up.
