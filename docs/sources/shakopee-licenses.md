# Shakopee Licenses (Tyler EnerGov Self Service)

Created: 2026-12-07 · Last updated: 2026-12-07

The License module of the City of Shakopee's EnerGov Self Service site
(<https://shakopeemn-energovpub.tylerhost.net/apps/selfservice#/search>), the same system and API as
[shakopee-permits](shakopee-permits.md) and [saint-paul-licenses](saint-paul-licenses.md). It lists 5,807 licenses
(2026-12-07), the oldest applied for on 2014-07-01: city business licenses (`ModuleName: 8`: rental housing, liquor
on and off sale, mobile food units, lower-potency hemp retail registrations, towing companies, right-of-way
registrations and others) and dog licenses (`ModuleName: 9`). Unlike Saint Paul, license contacts are public (owner,
applicant, rental manager). Registry entry: `shakopee-licenses`.

## Terms

Same site and terms as `shakopee-permits`: `shakopeemn-energovpub.tylerhost.net/robots.txt` and
`www.shakopeemn.gov/robots.txt` are 404, and there is no terms of use, disclaimer or reuse clause on the ePortal or
the city home page. Result: `automation_allowed: unclear`, `cost_model: free`. Better route: a license export or
open-data feed from the city; row in `docs/access-options.md`.

## Endpoints

Base: `https://shakopeemn-energovpub.tylerhost.net/apps/selfservice/api`, with the headers `tenantid: 1`,
`tenantname: ShakopeeMNProd` and `tyler-tenanturl: ShakopeeMNProd`.

| Endpoint                                             | Use                                                         |
| ---------------------------------------------------- | ----------------------------------------------------------- |
| `POST {base}/energov/search/search`                  | Search; `FilterModule: 10` is licenses                      |
| `GET {base}/energov/licenses/business/{CaseId}`      | One business license                                        |
| `POST {base}/energov/entity/contacts/search/search`  | License contacts: `{EntityId: CaseId, ModuleId: 8, ...}`    |
| `POST {base}/energov/businessEntities/search/search` | The business behind a license                               |

A license with no contacts answers the contacts call with `StatusCode` 204 (see
[shakopee-permits](shakopee-permits.md)), stored as a license without contacts.

Search body: `samples/shakopee-licenses/search-request.json` (the Saint Paul license body with `SearchModule: 1`,
`Keyword: ""` and no date window). Checked live on 2026-12-07:

- `SearchModule: 1`: all 5,807 licenses (`LicensesFound`), paged, under the 10,000-row paging limit, so one full
  pass reads everything.
- `SearchModule: 10` with a `LicenseCriteria.ApplicationDateFrom`/`To` window: 108 licenses applied for in November
  2026 (`samples/shakopee-licenses/search-november-2026.json`).
- Sort `AppliedDate` descending gives the newest first (`samples/shakopee-licenses/search-recent.json`).
- The contact search answers `ContactTypeName` (`Applicant`, `Owner`, `Rental Manager`), `FirstName`, `LastName`,
  `GlobalEntityName` (a firm) and `GlobalEntityId`; no address, phone or email (`samples/shakopee-licenses/license-contacts.json`).

## Fields

Search rows have the same fields as `saint-paul-licenses`: `CaseId`, `CaseNumber` (`RENT-004617-2026`), `CaseType`,
`CaseWorkclass`, `CaseStatus` (`Issued`, `In Review`, `Submitted - Online`, `Fees Due`, `Fees Paid`, `Expired`,
`Void`), `ApplyDate`, `IssueDate`, `ExpireDate` (`2999-01-01` while pending), `Address`, `AddressDisplay`,
`MainParcel` (9-digit Scott County PIN, set on most rentals and many business licenses), `ModuleName`, `DBA`,
`LicenseYear`, `CompanyName` (for rentals, the owner: a firm or a person's name), `CompanyTypeName`, `TaxID`
(empty in the sample), `BusinessId`, `BusinessStatus`.

## Size and freshness (2026-12-07)

- 5,807 licenses; 108 applications in November 2026; the newest was applied for on 2026-12-06. Rows change the same
  day.
- Most new rows are rental housing licenses; liquor, hemp, food and towing licenses come in bursts around renewals.

## Ingestion

`src/ingest/shakopee-licenses.ts` over `src/ingest/energov-licenses.ts`. Stored, daily: one full search pass
(`SearchModule: 1`, sorted by `LicenseNumber.keyword`, about 59 pages of 100, resumed by page across ticks), upsert
by `CaseId` with `content_hash`, `removed_at` for rows that leave the search. Skip `ModuleName: 9` (dog licenses: a
household's pet, not a business); any other module fails the run. Fetch contacts only for new or changed licenses
(one call each, at most 400 a run, so the first load takes about 15 ticks). A license added mid-pass with a lower
number shifts a row past the pass, so a pass that saw fewer stored and skipped rows than `TotalFound` marks nothing
removed and starts over; the third short pass in a row fails the run.
Mapping as `saint-paul-licenses` (`docs/schema/normalized.md`), plus contacts to `license_contacts` (`Owner` as
`owner`, `Applicant` as `applicant`, `Rental Manager` and others as `other` with `role_raw`).

## Join keys

- Parcel: `state_pin = '27139-' || MainParcel`, the same PIN field as `shakopee-permits`, whose PINs matched
  `metrogis-parcels`.
- Business: `CompanyName` and `DBA` (`name_norm`) to `age-liquor-licenses`, other business licenses, contract
  awards and payments; `BusinessId` groups one business's licenses.
- People: contacts and person-name rental owners go to `people_index` (`license_owner`, `license_applicant`).
