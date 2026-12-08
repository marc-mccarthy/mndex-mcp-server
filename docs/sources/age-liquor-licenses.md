# AGED Liquor Licenses

Created: 2026-12-07 · Last updated: 2026-12-07

The Department of Public Safety's Alcohol and Gambling Enforcement Division (AGED) keeps the statewide record of
liquor licenses, permits and each license's owners and officers, and publishes it in the AGED Public Data Access
app (`https://app.dps.mn.gov/AGEDIS5/DataAccess/pages/welcome`), "updated periodically throughout each business
day". Registry entry: `age-liquor-licenses`.

Result: `cost_model: free`, `automation_allowed: unclear`, `status: needs-human`. The data is free and has a JSON
endpoint with a change-date filter, but the host sits behind a Radware (ShieldSquare) bot manager that challenges
plain HTTP clients, so a Worker cannot count on reaching it.

## Pages

The app (Code On Time, ASP.NET) has five searches. Each takes one field at a time, and partial values match by
prefix ("M" in City returns every city starting with M):

| Page | Search fields |
| ---- | ------------- |
| `pages/license-search` | Iden, Licensee Name, DBA, License Type Code, City, Change Date |
| `pages/permit-search` | not driven |
| `pages/brand-search` | not driven |
| `pages/owner-officers-search` | Iden, Licensee Name, Last Name |

Each result row opens a detail form; the result grid also offers Print/Download as PDF, image, Excel or Word
(`ReportAsExcel`), not tried.

## Endpoints

Both searches are one POST to `https://app.dps.mn.gov/AGEDIS5/DataAccess/_invoke/GetPage`, a JSON body sent with
`Content-Type: application/x-www-form-urlencoded; charset=UTF-8` and `X-Requested-With: XMLHttpRequest`:

```json
{"controller":"SearchResults","view":"grid1","request":{"PageIndex":0,"PageSize":30,"PageOffset":0,"Filter":[],
 "ContextKey":"view1_SearchResults","FilterIsExternal":true,
 "ExternalFilter":[{"Name":"Parameters_ChangeDate","NewValue":"2026-12-04T00:00:00.000","Modified":true}],
 "LastView":"grid1","ViewType":"Grid","SupportsCaching":true}}
```

- License search: controller `SearchResults`, filters `Parameters_City`, `Parameters_ChangeDate` (an exact day),
  and by the form's labels `Iden`, `LicenseeName`, `DBA`, `LicenseTypeCode` (names not captured).
- Owner officers: controller `OwnerOfficersSearchResults`, context key `view1_OwnerOfficersSearchResults`, filter
  `Parameters_Iden` (a number), plus Licensee Name and Last Name.
- Paging: `PageIndex` and `PageSize`; the response has `TotalRowCount`.
- `POST https://app.dps.mn.gov/AGEDIS5/DataAccess/_invoke/Execute` runs form commands (Clear, Search).
- The response is `{"d": {"Fields": [...], "Rows": [[...]], "TotalRowCount": n, ...}}`: each row is an array in
  `Fields` order.

## Fields

License search (`SearchResults`):

| Field | Type | Notes |
| ----- | ---- | ----- |
| `iden` | int | License id, primary key; joins to owner officers |
| `LicenseeName` | text 80 | Legal licensee (business or person) |
| `DBA` | text 150 | Trade name |
| `LicenseStatus` | text 50 | `Approved`, `Canceled`, others not seen |
| `Address`, `suitebuildingNumber`, `City`, `State`, `ZipCode` | text | Premises address; ZIP sometimes ZIP+4 |
| `LicenseTypeCode` | text 80 | e.g. `ONSS` (on-sale and Sunday), `MOOFSL` (municipal off-sale), `CTCMBS`; no code list found yet |
| `ExpiredDate` | datetime | Expiration |
| `IssuingAuthority` | text 100 | City, county (`Kanabec Co`) or `State` |
| `County` | text 50 | |
| `modifiedDate` | date | "Change Date"; the incremental key |
| `Lic_Start_Date` | date | Often null |

Owner officers (`OwnerOfficersSearchResults`): `Iden`, `LastName`, `firstName` (first and middle names),
`LicenseeName`, `DBA`, `LicenseTypeCode`, `IssuingAuthority`, `Address`, `suitebuildingNumber`, `City`, `State`,
`ZipCode`, `ExpiredDate`, `liqOwnerOfficer_ID` (hidden primary key). Owners and officers are people: they go to
`people_index` with role `liquor license owner/officer` and join to the license by `Iden`.

## Measures

- City `Mora` returned 43 licenses, current and canceled back to at least 2021, so history is kept.
- Change Date 2026-12-04 returned 38 licenses: a daily slice by Change Date works for incremental fetch.
- The total count was not measured: an unfiltered request was challenged (below).

## What discovery fetched

On 2026-12-07: `pnpm capture` of the welcome page, then a Playwright session ran a City search (`Mora`), a Change
Date search (2026-12-04) and an owner search (Iden 240), saved to `captures/age-liquor-licenses/endpoints.json` and
`samples/age-liquor-licenses/`. The browser session was never shown a captcha. One plain `curl` POST of the City
search returned JSON; the next plain POST (no filter) returned `302 Found` from Radware (`rdwr`) with the
`validate.perfdrive.com` challenge script. Discovery does not solve or bypass bot challenges, so it stopped there.

## Terms

- [DPS privacy policy and terms](https://dps.mn.gov/privacy-policy) (the old `Pages/terms-conditions.aspx` redirects
  there): the only reuse limit is on photographs, "Licensing restrictions prohibit republication, retransmission,
  reproduction, or other use of the licensed material", and a liability disclaimer: DPS does not warrant "the
  accuracy, completeness, or usefulness of any information, apparatus, product, data, or process disclosed herein".
  No bot, scraping or data reuse clause.
- `https://app.dps.mn.gov/robots.txt` is a 404. `https://dps.mn.gov/robots.txt` has `Disallow: *.aspx` and
  `Disallow: /search` for all agents (it does not cover `app.dps.mn.gov`).
- License records are public data under the Data Practices Act; the app is free with no login.

## Owner's route

Ask AGED (651-201-7507) for a scheduled export of licenses and owners/officers (the grid's Excel report, or a file
by change date), or for MNdex to be allowlisted past the Radware challenge for `_invoke/GetPage`. Once either exists,
build `src/ingest/age-liquor-licenses.ts` against `fixtures/age-liquor-licenses.json`: a backfill by City prefix
(`A` to `Z`), then one Change Date day per run.
