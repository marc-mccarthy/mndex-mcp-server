# Cottage Grove Licenses (Tyler EnerGov Self Service)

Created: 2026-12-07 · Last updated: 2026-12-10

The License module of the City of Cottage Grove's EnerGov Self Service site
(<https://eplcss.cottagegrovemn.gov/energov_prod/selfservice#/search>), the same system and API as
[cottage-grove-permits](cottage-grove-permits.md) and [saint-paul-licenses](saint-paul-licenses.md). It lists 9,007
licenses (2026-12-07), all city business licenses (`ModuleName: 8`): rental dwellings, liquor (including temporary
on-sale), intoxicating cannabinoid (CBD) retail, therapeutic massage businesses, solicitors and peddlers, and
others. License contacts are public (applicant). Registry entry: `cottage-grove-licenses`.

## Terms

Same site and terms as `cottage-grove-permits`:

- City [copyright notice](https://www.cottagegrovemn.gov/copyright): "All content © 2006-2026 Cottage Grove, MN and
  its representatives. All rights reserved." No reuse or bot clause.
- `eplcss.cottagegrovemn.gov/robots.txt`: `User-agent: *` / `Disallow: /`.

Result: `automation_allowed: unclear` (robots.txt disallows the host; HARD RULE 2 still allows ingesting a page
anyone can reach without a login), `cost_model: free`. Better route: a license export from the city; row in
`docs/access-options.md`.

## Endpoints

Base: `https://eplcss.cottagegrovemn.gov/energov_prod/selfservice/api`, with the headers `tenantid: 1`,
`tenantname: CottageGroveMNProd` and `tyler-tenanturl: CottageGroveMNProd`.

| Endpoint                                             | Use                                                      |
| ---------------------------------------------------- | -------------------------------------------------------- |
| `POST {base}/energov/search/search`                  | Search; `FilterModule: 10` is licenses                   |
| `GET {base}/energov/licenses/business/{CaseId}`      | One business license                                     |
| `POST {base}/energov/entity/contacts/search/search`  | License contacts: `{EntityId: CaseId, ModuleId: 8, ...}` |

Search body: `samples/shakopee-licenses/search-request.json` (all licenses) and
`samples/shakopee-licenses/search-request-recent.json` (newest first) work unchanged with this tenant's headers.
Checked live on 2026-12-07:

- `SearchModule: 1`: all 9,007 licenses (`LicensesFound`), under the 10,000-row paging limit.
- `SearchModule: 10` with a November 2026 `ApplicationDate` window: 3 licenses
  (`samples/cottage-grove-licenses/search-november-2026.json`).
- Contacts: `Applicant` with `FirstName` and `LastName`; no address, phone or email
  (`samples/cottage-grove-licenses/license-contacts.json`).
- `pnpm capture` of a license detail page recorded only the app shell (25 requests); the API calls above were made
  with curl.

## Fields

As `saint-paul-licenses`. Quirks: `CaseNumber` often ends in a bare dash (`LIQ-003434-`, `RENT-001423-`), so the
number is unique only with its type prefix and must be kept as published; `MainParcel` is the 13-digit Washington
County PIN on rentals and empty on most business licenses; `IssueDate` is often set on unissued (`Submitted`,
`Fees Paid`) licenses; `ExpireDate` is often empty. `CaseStatus` values seen: `Issued`, `Submitted`, `Fees Due`,
`Fees Paid`, `Expired`. `Fees Paid` maps to `other`, not `pending`: 126 of the first 134 such rows were 2007 rental
licenses with business status Active, while a recent one had no issue date, so the value says neither.

## Size and freshness (2026-12-07)

- 9,007 licenses; 40 applied for from 2025-11-26 to 2026-12-03 in the newest page, so a few a week. Rows change the
  same day.

## Ingestion

`src/ingest/cottage-grove-licenses.ts` over `src/ingest/energov-licenses.ts`, the reader
[shakopee-licenses](shakopee-licenses.md#ingestion) describes. Stored, weekly: one full search pass (`SearchModule:
1`, sorted by `LicenseNumber.keyword`, about 91 pages of 100), upsert by `CaseId` with `content_hash`, `removed_at`
for rows that leave the search; contacts only for new or changed licenses. Mapping as `saint-paul-licenses`
(`docs/schema/normalized.md`); `Applicant` contacts to `license_contacts` and people_index `license_applicant`, keyed
`cottage-grove-energov:<GlobalEntityId>` like `cottage-grove-permits` contacts. Once the search lists more than
10,000 licenses the run fails with that count; then split the pass by `ApplicationDate` windows.

## Join keys

- Parcel: `state_pin = '27163-' || MainParcel` (rentals), the same PIN field as `cottage-grove-permits`; else
  `address_norm`.
- Business: `CompanyName` and `DBA` (`name_norm`); `BusinessId` groups one business's licenses.
- People: applicants and person-name rental owners go to `people_index`.
