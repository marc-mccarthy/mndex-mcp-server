# Shakopee ePortal Permits (Tyler EnerGov Self Service)

Created: 2026-12-06 · Last updated: 2026-12-07

The City of Shakopee's ePortal for permits and licenses runs on Tyler EnerGov Self Service:
<https://shakopeemn-energovpub.tylerhost.net/apps/selfservice#/home>, linked from the city's
[Building Inspections](https://shakopeemn.gov/government/departments/building-inspections) page. Its public
search returns every permit (building, electrical, mechanical, plumbing, fire and others) as JSON with no login.
It is the same Tyler API as [saint-paul-permits](saint-paul-permits.md); only the host and tenant differ.
Registry entry: `shakopee-permits`.

## Terms

- `shakopeemn-energovpub.tylerhost.net/robots.txt`: 404 (no rules). `www.shakopeemn.gov/robots.txt`: 404.
- No terms of use, disclaimer or reuse clause on the ePortal or on the city home page (its only policy link is
  recreation policies).

Result: `automation_allowed: unclear`, `cost_model: free`. Better route: a permit export or open-data feed
from the City of Shakopee; row in `docs/access-options.md`.

## Endpoints

Base: `https://shakopeemn-energovpub.tylerhost.net/apps/selfservice/api`. Every call sends the headers
`tenantid: 1`, `tenantname: ShakopeeMNProd`, `tyler-tenanturl: ShakopeeMNProd` and
`content-type: application/json` (from `GET {base}/Home/GetTenants`).

| Endpoint | Use |
| -------- | --- |
| `GET {base}/Home/GetTenants` | Tenant id and name for the headers |
| `POST {base}/energov/search/search` | Search; `SearchModule: 1` with `FilterModule: 2` is permits |
| `POST {base}/energov/permits/permitdetail` | One permit: value, scope, dates, inspector |
| `POST {base}/energov/entity/contacts/search/search` | One permit's contacts: applicant, contractor, owner |

A record with no contacts answers the contacts call HTTP 200 with `{"Result": null, "Success": false,
"ErrorMessage": "", "StatusCode": 204, ...}` (permit 31718E12-AF2E-4698-9C22-833E3DB576E7 here, a Cottage Grove
permit and a Shakopee license, checked 2026-12-07); every EnerGov loader reads `StatusCode` 204 on that call as no
contacts.

The request bodies are the same as Saint Paul's (see [saint-paul-permits](saint-paul-permits.md)); the
search body in `samples/shakopee-permits/search-request.json` was sent unchanged (page 1, 5 a page, sorted by
`IssueDate` descending).

## Size and freshness (2026-12-06)

- 135,866 permits in the search (`PermitsFound`), issued since 1985-08-20.
- Permits issued the previous day are listed: 4 of the 5 newest were issued 2026-12-05. The newest row had an
  issue date of 2026-12-31 on an expired permit (a bad date); skip issue dates after the fetch date.
- Search calls take about half a second.
- Numbers carry a type prefix, a counter and the year: `ELEC-039790-2026`, `ELER-…`, `MECR-…`, `FIRE-…`.

## Ingestion

`src/ingest/shakopee-permits.ts` holds the site's settings over the shared EnerGov reader in
`src/ingest/energov-permits.ts`, which works as described in [saint-paul-permits](saint-paul-permits.md#ingestion):
daily, one week of dates at a time (`SearchModule: 2`; checked 2026-12-07: issued 2026-11-24 to 2026-11-30 gave 70
permits, all in range), permits issued or finaled in the last 14 days, and every 30 days, and on the first load,
every permit issued since 1985-01-01 (the oldest issue date in the search is 1985-08-20, `SH006812`). Issue dates
after today are skipped. The first load fetches detail and contacts for about 136,000 permits, 400 a run, so it
takes about two weeks of hourly ticks; later runs are a few dozen permits a day. Contractor contacts whose person
name is just their contact type (`ELECTRICAL CONTRACTOR`) keep the company name; with no company they are dropped.
`people_index.shared_key` is `shakopee-energov:<GlobalEntityId>`.

## Fields

Search rows (`EntityResults[]`), detail (`Result`) and contacts (`Result[]`) have the same fields as
Saint Paul's: `CaseId`, `CaseNumber`, `CaseType`, `CaseWorkclass`, `CaseStatus`, `IssueDate`, `ApplyDate`,
`ExpireDate`, `FinalDate`, `Address` (number, street, type, city, ZIP, `FullAddress`) and `MainParcel` in the
search; `PermitType`, `WorkClassName`, `Description` (scope), `Value` (job value, `40000.0000`), `SquareFeet`,
`FinalizeDate`, `MainParcelNumber`, `DistrictName` (`City of Shakopee`) and `AssignedTo` (city inspector) in
the detail; `ContactTypeName` (`Applicant`, `Electrical Contractor`, `Owner` and others), `GlobalEntityName`,
`FirstName`, `LastName` and `GlobalEntityId` in the contacts.

## Join keys

- Parcel: `MainParcel` is the 9-digit Scott County PIN; `state_pin = '27139-' || MainParcel`. All 5 PINs in the
  sample matched a Shakopee parcel in `metrogis-parcels` (Scott layer) with the same house number and street.
- Contractor: `GlobalEntityName` of the contractor contact, matched to `dli-licenses` by normalized business
  name (possible matches only); `GlobalEntityId` groups one contractor's permits.
- People: contact names go to `people_index` in their published role.

## Quirks

- Contractor contacts can carry placeholder person names (`FirstName: ELECTRICAL`, `LastName: CONTRACTOR`);
  keep the company name and drop such placeholders from `people_index`.
- `AssignedToEmail` (a city staff email) is in the detail; do not store it.
- The same search covers plans, inspections, code cases and licenses (not evaluated).
