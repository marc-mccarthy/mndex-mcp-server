# Cottage Grove Permits (Tyler EnerGov Self Service, history only)

Created: 2026-12-06 · Last updated: 2026-12-07

The City of Cottage Grove takes every permit online through Tyler EnerGov Self Service:
<https://eplcss.cottagegrovemn.gov/energov_prod/selfservice#/home>, linked from the city's
[Permits](https://www.cottagegrovemn.gov/681/Permits) and
[Residential Permits](https://www.cottagegrovemn.gov/208/Residential-Permits) pages. Its public search answers
with JSON and no login, but it shows permit history only: newer permits are not public. It is the same Tyler API
as [saint-paul-permits](saint-paul-permits.md) and [shakopee-permits](shakopee-permits.md). Registry entry:
`cottage-grove-permits`. Bids: `cottage-grove-bids` was skipped (2 RFPs, both closed in 2023; construction bids
go through QuestCDN).

## Terms

- City [copyright notice](https://www.cottagegrovemn.gov/copyright): "All content © 2006-2026 Cottage Grove, MN
  and its representatives. All rights reserved." No reuse or bot clause.
- `eplcss.cottagegrovemn.gov/robots.txt`: `User-agent: *` / `Disallow: /`.
- `www.cottagegrovemn.gov/robots.txt`: `Crawl-delay: 10`; its AI-crawler group also disallows `/bids.aspx`.
- [Permit History](https://www.cottagegrovemn.gov/787/Permit-History): "To request permit history, please email
  building@cottagegrovemn.gov".

Result: `automation_allowed: unclear`, `cost_model: free`. Better route: a recurring permit export from the
Building Division; row in `docs/access-options.md`.

## Endpoints

Base: `https://eplcss.cottagegrovemn.gov/energov_prod/selfservice/api`. Every call sends the headers
`tenantid: 1`, `tenantname: CottageGroveMNProd`, `tyler-tenanturl: CottageGroveMNProd` and
`content-type: application/json` (from `GET {base}/Home/GetTenants`).

| Endpoint | Use |
| -------- | --- |
| `GET {base}/Home/GetTenants` | Tenant id and name for the headers |
| `POST {base}/energov/search/search` | Search; `FilterModule: 2` is permits |
| `POST {base}/energov/permits/permitdetail` | One permit: value, scope, dates, inspector |
| `POST {base}/energov/entity/contacts/search/search` | One permit's contacts (contractor) |

A permit with no contacts answers the contacts call with `StatusCode` 204 (see
[shakopee-permits](shakopee-permits.md)), stored as a permit without contacts.

Bodies are Saint Paul's. With `SearchModule: 1` the server ignored `PermitCriteria.IssueDateFrom` and returned
every permit; with `SearchModule: 2` the date filters worked
(`samples/cottage-grove-permits/search-request-by-number.json`, last sent with `ApplyDateFrom` 2023-01-01).

## Size and freshness (2026-12-06)

- 71,976 permits in the search, sorted by `IssueDate`: the newest issue dates are 2025-08-06 and 2025-07-01, on
  permits applied for in 2020 and 2019.
- By `ApplyDateFrom`: 55 since 2023-01-01 (the latest applied 2023-09-27), 1 since 2024-01-01 (a 2026 water
  meter permit, `WM-2026-040760`, in review), 0 issued since 2026-11-01. The city still takes permits online,
  so the public view stopped updating in 2023.
- Issue dates go back to 1994-01-31 (checked 2026-12-07, sorted by `IssueDate` ascending).
- Numbers: EnerGov permits `2022-020010` (year, counter); legacy imports `CG-2019-02026` and `DEN-2019-00113`
  with type `Legacy - Permit`, a text address and no parcel.

## Ingestion

`src/ingest/cottage-grove-permits.ts` holds the site's settings over the shared EnerGov reader in
`src/ingest/energov-permits.ts`, which works as described in [saint-paul-permits](saint-paul-permits.md#ingestion):
daily, permits issued or finaled in the last 14 days (a few cheap empty searches while the public view stays
frozen, and new permits are picked up if the city publishes them again), and every 30 days, and on the first load,
every permit issued since 1994-01-01 (the oldest issue date in the search is 1994-01-31, `CG-1994-00031`, a legacy
import). Every permit, legacy ones included, gets its detail and contacts, so the first load of about 72,000
permits takes about a week of hourly ticks at 400 a run. A legacy row whose address lines are empty is read from
`FullAddress`, which on legacy rows holds the street only (`9637 85TH ST S`).

## Fields

As Shakopee's: search rows carry `CaseId`, `CaseNumber`, `CaseType`, `CaseWorkclass`, `CaseStatus`, `IssueDate`,
`ApplyDate`, `ExpireDate`, `FinalDate`, `Address` and `MainParcel`; the detail adds `Description` (often
plat lot and block, `Cardinal Reserve L3 B2`), `Value` (`248003.0000`), `SquareFeet`, `MainParcelNumber` and
`DistrictName` (`Cottage Grove`); contacts carry `ContactTypeName` (`Contractor`), `GlobalEntityName`,
`FirstName`, `LastName` and `GlobalEntityId`.

## Join keys

- Parcel: `MainParcel` is the 13-digit Washington County PIN; `state_pin = '27163-' || MainParcel`. The sampled
  `0302721220011` matched `metrogis-parcels` (Washington layer) at 6220 Jarvis, Cottage Grove.
- Contractor: `GlobalEntityName` matched to `dli-licenses` by normalized business name (possible matches only).
- People: contact names go to `people_index` in their published role.

## Quirks

- Dates in search rows are local time without a zone; detail dates are UTC.
- `AssignedTo` is a city inspector; do not store staff emails.
