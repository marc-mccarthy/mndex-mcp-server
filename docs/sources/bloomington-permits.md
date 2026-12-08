# Bloomington Building Permits

Created: 2026-12-06 · Last updated: 2026-12-07

Building permits issued by the City of Bloomington (Building and Inspections), one xlsx per month, linked from
[Permit Status, Inspection Results and Monthly Building Reports](https://www.bloomingtonmn.gov/bldg/permit-status-inspection-results-and-monthly-building-reports).
Each row has the permit number, issue date, tenant name, address, scope and valuation. There is no contractor,
owner, parcel or permit status. Registry entry: `bloomington-permits`. The city's bids are `bloomington-bids`.

The live permit system, the CityView portal (`https://permits.bloomingtonmn.gov/prodportal/`, Harris
Municipal Software), shows a CAPTCHA before its permit, planning and property search pages. Per the
`DECISION:` that MNdex does not get past bot checks, it is recorded but not used.

## Terms

- `www.bloomingtonmn.gov/robots.txt`: Drupal default, `User-agent: *` with `Disallow:` only for Drupal paths
  (`/core/`, `/admin/`, `/search/`, `/user/login` and similar). `/bldg/` and `/sites/default/files/` are allowed.
  `permits.bloomingtonmn.gov/robots.txt` returns an IIS 404 page (no rules).
- Website footer: "©2026 City of Bloomington MN. All Rights Reserved."; CityView footer: "© City of
  Bloomington, MN. All Rights Reserved." No terms of use, reuse or bot clause (as for `bloomington-bids`).
- The reports page: "To obtain additional permit information, please submit a data request through our Data
  Practices Center."

Result: `automation_allowed: unclear` (copyright notice with no reuse grant), `cost_model: free`.

## Endpoints

| Endpoint | Use |
| -------- | --- |
| `GET https://www.bloomingtonmn.gov/bldg/permit-status-inspection-results-and-monthly-building-reports` | Reports page; lists every monthly xlsx as an `href` ending in `.xlsx` |
| `GET https://www.bloomingtonmn.gov/sites/default/files/<YYYY-MM>/<name>.xlsx` | One month's issued building permits |
| `GET https://permits.bloomingtonmn.gov/prodportal/Permit/Locator` | CityView permit search, behind a CAPTCHA (not used) |
| `GET https://permits.bloomingtonmn.gov/prodportal/Property` | CityView property search, behind a CAPTCHA (not used) |

Plain HTTP works for the page and the files (no cookie, no bot wall). The file path is not predictable: the
folder is the upload month, and names vary (`Building-Permits-Issued-November-2026.xlsx`,
`Building%20Permits%20Issued%20July%202021.xlsx`, `building_permits_issued_march_2021.xlsx`, and one
`October 1 run of January 2021 ... (5).xlsx`). Read the links from the reports page; take the month and year
from the link text or name.

## Files

71 xlsx links on 2026-12-06, from January 2021 to November 2026 (posted in early December). Older reports
(2017 to 2018) are PDFs under `/sites/default/files/`, not linked from the current page; skipped.

Each xlsx is a zip with one sheet (`xl/worksheets/sheet1.xml`) and `xl/sharedStrings.xml`, entries deflated
with method 8, which `DecompressionStream('deflate-raw')` inflates (checked in a browser on the 2021-02,
2024-11 and 2026-11 files). Row 1 is the header; the layout is the same from 2021 to 2026, except that 2024
on adds an empty column H. A re-run report ("October 1 run of January 2021 Building Permits Issued January 2021
(5).xlsx", checked 2026-12-07) starts with an empty row, its header in row 2, and has `Applicant Valuation` before
`Total Valuation`; the loader takes the first row that holds `Permit Number` as the header. "Buidling Permits
Issued November 2023.xlsx" has another layout (`Tenant Name`, `Location`, `Description`, `Applicant Valuation`,
`Total Valuation`, `Permit Application Type`, `Building Use`, `Date Entered`, `Permit Number`): no issue date, so
it is skipped and counted rather than storing the entry date as the issue date.

| Column | Header | Type | Notes |
| ------ | ------ | ---- | ----- |
| A | Permit Number | string | `PRBD` + year + 6 digits (`PRBD202608448`); unique id; the year is when the application was made |
| B | Date Issued | number | Excel serial day (46328 = 2026-11-02) |
| C | Tenant Name | string | Business or project name; blank for most homes |
| D | Location | string | `<number> <street>, BLOOMINGTON, MN <zip>`, uppercase |
| E | Description | string | Free-text scope |
| F | Applicant Valuation | number | Value the applicant gave |
| G | Total Valuation | number | City valuation (lower than F for homes, where the city uses its own table) |
| H | calGNContactDescription | string | 2024 on; always empty |

Counts: 147 permits in November 2026 (all `PRBD`, total valuation $56.4 million), 122 in November 2024, 103
in February 2021. About 100 to 150 a month, so about 9,000 for 2021 to 2026. Only building permits: no
plumbing, mechanical, electrical or demolition permits.

## Ingestion notes

- `src/ingest/bloomington-permits.ts` checks daily: it fetches the reports page, collects `.xlsx` links not
  loaded before (keyed by URL), loads them oldest report month first (month and year from the file name), and
  upserts by permit number with `content_hash`, 100 permits per batch, resuming mid-file from its cursor. The
  city may re-post a month under a new URL; the upsert absorbs duplicates. A file replaced at the same URL is
  not read again (the page gives no modified date). A file without the expected columns is skipped and counted
  in `rows_skipped`, and it is not marked loaded, so each later pass tries it again until it reads; a row with no
  permit number or a non-numeric date or valuation is skipped and counted. The cursor lists such a file under
  `skipped`. When it fails again on a later pass, it also counts as read, so it alone never fails the run. A file
  that fails for the first time counts in full, so a changed layout still fails the run. That failed run still saves
  the cursor, so the next pass counts the report as a repeat. `source_as_of` is the
  file's `Last-Modified`. A file read late never replaces a permit or its tenant written from a file with a later
  `Last-Modified`; when either file has no `Last-Modified`, the later load wins. Nothing is marked removed. The
  tenant goes to `permit_contacts` as `tenant`; people_index has no tenant role, so it is not indexed.
- Join to parcels by normalized address to `metrogis-parcels` (Hennepin County). Not checked yet.
- No contractor name, so these permits do not feed `contractor_profile`; they do feed `property_profile` and
  new-construction alerts by value.
