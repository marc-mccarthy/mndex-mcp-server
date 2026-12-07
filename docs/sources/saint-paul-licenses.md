# Saint Paul PAULIE Licenses (Tyler EnerGov Self Service)

Created: 2026-12-07 · Last updated: 2026-12-07

The License module of PAULIE, the City of Saint Paul's EnerGov Self Service site
(<https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice#/search>), the same system and API as
[saint-paul-permits](saint-paul-permits.md). It lists 22,412 licenses (2026-12-07) of two kinds: city business
licenses (liquor, food, tobacco, rental and other DSI licenses; `ModuleName: 8`) and trade competency cards
(ventilation, steam and hot water, refrigeration and others, master and journeyworker; `ModuleName: 9`). The
search, the business license detail and the competency card detail answer JSON with no login. License contacts
answer 412 (`You must be a contact on this record to see this information`). Registry entry: `saint-paul-licenses`.

## Terms

Same site and terms as `saint-paul-permits`: no terms of use or reuse clause on the PAULIE pages,
`robots.txt` is 404, and the city's [Website Policies](https://www.stpaul.gov/website-policies) cover only privacy
("All information collected is subject to the Minnesota Government Data Practices Act."). Result:
`automation_allowed: unclear`, `cost_model: free`. Better route: a license export or open-data feed from PAULIE
(the city's open-data `Liquor_Licenses` view stopped at 2025-07-01 with AMANDA); row in `docs/access-options.md`.

## Endpoints

Base: `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api`, with the same `tenantid: 1`,
`tenantname: cityofstpaulmnprod` and `tyler-tenanturl: cityofstpaulmnprod` headers as the permit calls.

| Endpoint                                              | Use                                                  |
| ----------------------------------------------------- | ---------------------------------------------------- |
| `POST {base}/energov/search/search`                   | Search; `FilterModule: 10` is licenses               |
| `GET {base}/energov/licenses/business/{CaseId}`       | One business license: business, DBA, ward, dates     |
| `GET {base}/energov/licenses/professional/{CaseId}`   | One competency card: holder name, company, dates     |
| `POST {base}/energov/businessEntities/search/search`  | The business behind a license (company, DBA, status) |
| `POST {base}/energov/entity/contacts/search/search`   | 412 for licenses (contacts are not public)           |
| `GET {base}/energov/licenses/business/licensestatus`, `businessstatus`, `businessTypes`, `companyTypes`; `GET {base}/energov/licenses/professional/status` | Search form lists |

Search body: the permit search body (`samples/saint-paul-licenses/search-request.json`) with `FilterModule: 10`
and a `LicenseCriteria` object. Checked live on 2026-12-07:

- `SearchModule: 1`, `Keyword: ""`: all 22,412 licenses (`LicensesFound`), paged; paging stops at 10,000 rows as
  for permits.
- `SearchModule: 10` with `LicenseCriteria.ApplicationDateFrom`/`ApplicationDateTo` and the paging repeated in
  `LicenseCriteria`: 3,059 licenses applied for in November 2026 (`TotalFound`; `LicensesFound` reads 0 in this
  mode). `ApplyDate` moves on renewal: a competency card issued 2025-12-01 shows an application on 2026-11-05.
  `IssueDateFrom`/`To` and `ExpirationDateFrom`/`To` exist in the same object but were not tested.
- `SortBy`: `LicenseNumber.keyword`, `CompanyName.keyword`, `AppliedDate`, `MainAddress`.
- A keyword search (`liquor`) finds 794 licenses.

## Size and freshness (2026-12-07)

- 22,412 licenses; November 2026 had 3,059 applications or renewals. Rows change the same day.
- Search calls take about 8 seconds, like the permit search.

## Fields

Search result (`EntityResults[]`), both kinds: `CaseId` (GUID), `CaseNumber` (business: `DSIBLLIQ-000182-2025`;
competency card: a plain number), `CaseType` (license type), `CaseWorkclass`, `CaseStatus` (`Active`, `Issued`,
`Withdrawn`, `Expired` and others), `IssueDate`, `ApplyDate`, `ExpireDate` (local time), `Address` and
`AddressDisplay` (premises; for a card, the company's address), `MainParcel` (Ramsey PIN, business licenses),
`ModuleName` (8 business, 9 card), `DBA`, `LicenseYear`, `CompanyName`, `CompanyTypeName`, `TaxID` (Minnesota tax
ID, often empty), `OpenedDate`, `ClosedDate`, `BusinessId`, `BusinessStatus`. `HolderFirstName` and
`HolderLastName` are empty in the search, even for cards.

Business license detail (`Result`): `LicenseNumber`, `LicenseType`, `Classification`, `LicenseDetailsStatus`,
`LicenseDistrict` (ward), `ApplicationDate`, `IssuedDate`, `ExpirationDate`, `LastRenewalDate` (UTC), `DBAName`,
`CompanyType`, `BusinessDetailsStatus`, `OpenDate`, `ClosedDate`, `BusinessId`, `IssuedBy` and `IssuedByEmail`
(city staff; do not store the email).

Competency card detail (`Result`): `LicenseHolder`, `FirstName`, `MiddleName`, `LastName`, `Company`, plus the same
license fields (`LicenseDistrict` is `External to St. Paul` for out-of-city holders).

## Ingestion plan

Stored, daily: search `SearchModule: 10` one month of `ApplicationDate` at a time (under the 10,000-row page
limit), sorted by `LicenseNumber.keyword`, for the last 45 days each day and every month since the first
application date once a month; upsert by `CaseId` with `content_hash` over the search row. For new or changed
competency cards, fetch the card detail for the holder's name (one call each); business licenses need no detail
call for the stored fields. Licenses whose search row is gone on the monthly full pass get `removed_at`. Whether
every license has an `ApplicationDate` is not yet checked: the ingest chunk must compare the monthly windows'
sum with the unfiltered total (22,412) and fall back to keyword-free paging by `LicenseNumber.keyword` in both
sort directions if rows are missing.

## Join keys

- Parcel: `state_pin = '27123-' || MainParcel`. 3 of 3 checked on 2026-12-07 matched a Ramsey parcel in
  `metrogis-parcels` on the same street (e.g. 525 Selby Ave license, parcel 521 Selby Ave).
- Business: `CompanyName` and `DBA` (`name_norm`) to `age-liquor-licenses`, `minneapolis-licenses`, businesses and
  contract awards; `TaxID` (Minnesota tax ID) where present; `BusinessId` groups one business's licenses.
- Contractor: a card's `Company` to `dli-licenses` and permit contractors by name (possible matches only).
- People: competency card holders go to `people_index` (role: license holder).

## Quirks

- License contacts (owners, managers) are not public, unlike permit contacts.
- Detail dates are UTC; search dates are local without a zone.
