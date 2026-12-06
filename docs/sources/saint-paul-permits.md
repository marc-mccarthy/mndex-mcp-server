# Saint Paul PAULIE Permits (Tyler EnerGov Self Service)

Created: 2026-12-06 · Last updated: 2026-12-06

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
| `POST {base}/energov/search/search`        | Search all modules; `SearchModule: 1` with `FilterModule: 2` is permits |
| `POST {base}/energov/permits/permitdetail` | One permit: value, description, dates, expiry, ward, inspector |
| `POST {base}/energov/entity/contacts/search/search` | One permit's contacts: applicant, contractor, owner    |
| `POST {base}/energov/entity/inspections/search/search` | One permit's inspections                           |
| `POST {base}/energov/entity/fees/search`   | One permit's fees                                              |
| `GET {base}/energov/search/criteria`       | Search form setup                                              |
| `GET {base}/Home/GetTenants`, `{base}/CommonSetting/` and others | Page setup (not needed)                  |

Search body (`samples/saint-paul-permits/search-request.json` holds a full one): `Keyword` (empty for all),
`ExactMatch`, `SearchModule: 1`, `FilterModule: 2`, `PageNumber` (from 1), `PageSize` (up to 100 tested), `SortBy`
(`IssueDate`, `PermitNumber.keyword`, `FinalDate`, `MainAddress`), `SortAscending`, and a `PermitCriteria` object
with the same sort. `PermitCriteria.IssueDateFrom` was ignored in a replay (the total stayed 1,366,218), so
incremental fetch sorts by `IssueDate` descending and stops at the cursor.

Detail body: `{"EntityId": "<CaseId>", "ModuleId": 1}`. Contacts body:
`{"EntityId": "<CaseId>", "ModuleId": 1, "PageNumber": 1, "PageSize": 10, "SortField": "", "IsSortedInAscendingOrder": true}`.

## Size and freshness (2026-12-06)

- 1,366,218 permits in the search, 13,663 pages of 100. Permits issued today are already listed: 97 of the 100
  newest were issued 2026-12-01 to 2026-12-06.
- Search calls take about 8 seconds.
- New-system permit numbers carry a type prefix and year (`DSIBLDRC-070503-2026`); migrated ones are
  `YY-NNNNNN` (`14-199903`) or `00-NNNNNN`.

## Incremental fetch

Daily: page the search by `IssueDate` descending until issue dates fall 14 days behind the last run, then call
detail and contacts for each new or changed permit (3 requests per permit, about 100 permits a day). Skip issue
dates after the fetch date (bad migrated dates such as year 5014). Status changes on older permits come
through a monthly pass sorted by `FinalDate` descending. No full history load: 2015-06-30 to 2025-06-30 comes
from `saint-paul-permits-open-data`.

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
across permits).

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
