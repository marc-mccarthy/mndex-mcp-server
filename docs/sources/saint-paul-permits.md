# Saint Paul PAULIE Permits (Tyler EnerGov Self Service)

Created: 2026-12-06 · Last updated: 2026-12-10

PAULIE is the City of Saint Paul's permitting and licensing system since mid-2025, run on Tyler EnerGov Self
Service: <https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice#/search> (linked from
<https://www.stpaul.gov/paulie>). Its public search covers permits from 1999 to today (older cases migrated from
the city's AMANDA system), plus plans, inspections, code cases, requests and licenses. The search, detail and
contacts calls are JSON over POST with no login. Registry entry: `saint-paul-permits`. The city's open-data
permit layer stopped at 2025-06-30 when PAULIE replaced AMANDA; see
[saint-paul-permits-open-data](saint-paul-permits-open-data.md).

## Terms

- No terms of use, disclaimer or reuse clause on the PAULIE pages.
- `cityofstpaulmn-energovweb.tylerhost.net/robots.txt`: 404 (no rules).
- City [Website Policies](https://www.stpaul.gov/website-policies) cover only privacy: "All information
  collected is subject to the Minnesota Government Data Practices Act." Nothing on reuse or automated access.

Result: `automation_allowed: unclear`, `cost_model: free`. Better route: a permit export or open-data feed
from PAULIE (the city published one for AMANDA until 2025-06-30); row in `docs/access-options.md`.

## Endpoints

Base: `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api`. Every call sends the headers
`tenantid: 1`, `tenantname: cityofstpaulmnprod`, `tyler-tenanturl: cityofstpaulmnprod` and
`content-type: application/json`.

| Endpoint                                   | Use                                                            |
| ------------------------------------------ | -------------------------------------------------------------- |
| `POST {base}/energov/search/search`        | Search; `FilterModule: 2` is permits, `SearchModule: 2` applies their date filters |
| `POST {base}/energov/permits/permitdetail` | One permit: value, description, dates, expiry, ward, inspector |
| `POST {base}/energov/entity/contacts/search/search` | One permit's contacts: applicant, contractor, owner    |
| `POST {base}/energov/entity/inspections/search/search` | One permit's inspections                           |
| `POST {base}/energov/entity/fees/search`   | One permit's fees                                              |
| `GET {base}/energov/search/criteria`       | Search form setup                                              |
| `GET {base}/Home/GetTenants`, `{base}/CommonSetting/` and others | Page setup (not needed)                  |

Search body (`samples/saint-paul-permits/search-request.json` holds the page's full one): `Keyword` (empty for
all), `ExactMatch`, `SearchModule`, `FilterModule: 2`, `PageNumber` (from 1), `PageSize` (up to 100 tested),
`SortBy` (`IssueDate`, `PermitNumber.keyword`, `FinalDate`, `MainAddress`), `SortAscending`, and a `PermitCriteria`
object with the same paging and sort. Checked live on 2026-12-06:

- With `SearchModule: 1` the server ignores `PermitCriteria` date filters (the total stays 1,366,218). With
  `SearchModule: 2` and the paging repeated inside `PermitCriteria`, `IssueDateFrom`/`IssueDateTo` and
  `FinalDateFrom`/`FinalDateTo` work, and `To` includes the whole day
  (`samples/saint-paul-permits/search-response-finaled.json`).
- The other modules' criteria may be empty objects (`{}`) but must be present, else the answer is
  `{"Message":"An error has occurred."}`. The sort lists are not needed.
- Paging stops at 10,000 rows: page 100 of 100 answers, page 101 is empty.

## Ingestion

`src/ingest/saint-paul-permits.ts` (the site's settings) over the shared EnerGov reader in
`src/ingest/energov-permits.ts`, daily. It searches one week of dates at a time (`SearchModule: 2`, sorted by
`PermitNumber.keyword` so pages stay stable, 100 a page): permits issued in the last 14 days and permits finaled in
the last 14 days; every 30 days, and on the first load, every permit issued since 2025-07-01. It keeps only
permits issued from 2025-07-01 to today (earlier years come from `saint-paul-permits-open-data`; this also drops
impossible migrated dates). A permit whose search columns match the stored row is skipped; a new or changed one
gets its detail and contacts (two calls), at most 400 permits a run, resumed across ticks. Nothing is marked
removed: the search keeps cancelled permits with their status. A changed value or description with no change in
the search row is picked up only when the search row changes too. A refetched permit's contacts and people_index
rows are rewritten, so their `first_seen_at` becomes the refetch time, as in the other permit sources.

Detail body: `{"EntityId": "<CaseId>", "ModuleId": 1}`. Contacts body:
`{"EntityId": "<CaseId>", "ModuleId": 1, "PageNumber": 1, "PageSize": 100, "SortField": "", "IsSortedInAscendingOrder": true}`.

## Size and freshness (2026-12-06)

- 1,366,218 permits in the search, 13,663 pages of 100. Permits issued today are already listed: 97 of the 100
  newest were issued 2026-12-01 to 2026-12-06.
- Search calls take about 8 seconds.
- July 2025 had about 7,600 permits and the week of 2026-11-30 about 870 (counted with the date filter), so
  about 100,000 permits since 2025-07-01. With `SOURCE_REQUEST_DELAY_MS` at 1,000, a 10-minute tick fetches about
  250 permits, so the first load takes about 400 hourly ticks (two to three weeks).
- New-system permit numbers carry a type prefix and year (`DSIBLDRC-070503-2026`); migrated ones are
  `YY-NNNNNN` (`14-199903`) or `00-NNNNNN`.

## Fields

Search result (`EntityResults[]`):

| Field                | Type    | Notes                                                    |
| -------------------- | ------- | -------------------------------------------------------- |
| `CaseId`             | GUID    | Record ID for detail and contacts calls                  |
| `CaseNumber`         | string  | Permit number                                            |
| `CaseType`           | string  | e.g. `Residential Building Remodel by Licensed Contractor` |
| `CaseWorkclass`      | string  | e.g. `Residential Remodel`                               |
| `CaseStatus`         | string  | e.g. `Issued`, `Complete`, `Cancelled`                   |
| `IssueDate`, `ApplyDate`, `ExpireDate`, `FinalDate` | local ISO datetime | Some migrated dates are impossible |
| `Address`            | object  | Number, street, type, unit, city, ZIP, `FullAddress`     |
| `MainParcel`         | string  | Ramsey County PIN, 12 digits                             |
| `Description`        | string  | Usually empty here; filled in the detail                 |

Detail (`Result`): `PermitNumber`, `PermitType`, `PermitStatus`, `WorkClassName`, `Description` (scope),
`Value` (job value), `SquareFeet`, `IssueDate`, `ExpireDate`, `FinalizeDate`, `ApplyDate` (UTC), `MainAddress`,
`MainParcelNumber`, `DistrictName` (ward), `AssignedTo` (city inspector).

Contacts (`Result[]`): `ContactTypeName` (`Applicant`, `Contractor/Contracting Company`, `Stated Property
Owner` and others), `GlobalEntityName` (company), `FirstName`, `LastName`, `GlobalEntityId` (stable contact ID
across permits). Some `Legacy Contact` names are the site's mask `*******`; a name with no letter or digit is
dropped (`toContact` in `src/ingest/energov-permits.ts`), and `migrations/0024_masked_permit_contacts.sql` deleted the
12 stored before.

## Join keys

- Parcel: `state_pin = '27123-' || MainParcel`. All 3 PINs checked on 2026-12-06 matched a Ramsey parcel in
  `metrogis-parcels` with the same street address.
- Contractor: `GlobalEntityName` of the `Contractor/Contracting Company` contact, matched to `dli-licenses` by
  normalized business name (possible matches only); `GlobalEntityId` groups one contractor's permits.
- People: contact names go to `people_index` in their published role (applicant, contractor contact, stated
  property owner).

## Quirks

- The search keeps all modules' sort lists in its body; send the whole body, changing only paging and sort.
- Search dates are local time without a zone; detail dates are UTC.
- `AssignedToEmail` (a city staff email) is in the detail; do not store it.
