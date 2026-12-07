# Rochester Building Permits

Created: 2026-12-06 · Last updated: 2026-12-07

Building, trade, sign, grading and demolition permits issued by the City of Rochester (Community Development,
Building Safety), with the Olmsted County parcel, valuation, scope, contractor and owner. Two routes, both
public and with no login:

- **Monthly Detail Report Spreadsheets** (the ingestion source): one xlsx per month of issued permits, in the
  city's Laserfiche WebLink repository, linked from the
  [Building Permit Reports Archive](https://www.rochestermn.gov/council-administration/plans-reports-studies/building-permit-reports-archive/).
- **Accela Citizen Access** (`https://aca-prod.accela.com/ROCHESTER/`): the live permit system. Its public
  search by date range lists applications and permits with their current status and has a "Download results"
  CSV export. It has no contractor, owner, parcel or value in the list.

Registry entry: `rochester-permits`. The city's bids are `rochester-bids`.

## Terms

- `www.rochestermn.gov/robots.txt`: `User-agent: *` with `Disallow:` only for `/bin/`, `/config/`,
  `/install/`, `/umbraco/`, `/views/` and `/sandbox/`; the archive page is allowed.
  `lf.rochestermn.gov/robots.txt` and `aca-prod.accela.com/robots.txt` return 404 (no rules).
- City website footer: "© 2026 City of Rochester". No terms of use; the
  [privacy policy](https://www.rochestermn.gov/privacy-policy/) covers the Data Practices Act only, nothing
  about bots or reuse (see `docs/sources/rochester-bids.md`).
- The archive page invites use: the spreadsheets list "each permit by various searchable and sortable
  categories, such as permit type, date of issue, parcel, address, quadrant, valuation, work description,
  contractor, and owner", and it warns "the numbers in archived reports may change due to updates to permits
  and valuations."
- Laserfiche WebLink and Accela Citizen Access show no terms, disclaimer or reuse clause.

Result: `automation_allowed: unclear` (copyright notice with no reuse grant), `cost_model: free`.

## Endpoints

### Laserfiche WebLink (monthly spreadsheets)

Base: `https://lf.rochestermn.gov/WebLink`. Plain HTTP works with no cookie or session.

| Endpoint | Use |
| -------- | --- |
| `POST {base}/FolderListingService.aspx/GetFolderListing2` | Folder contents as JSON |
| `GET {base}/ElectronicFile.aspx?docid=<entryId>&dbid=0&repo=ROCHESTER` | The file itself (`application/octet-stream`) |
| `GET {base}/Browse.aspx?id=<folderId>&dbid=0&repo=ROCHESTER` | Human folder page (Angular; calls the services) |
| `GET {base}/DocView.aspx?id=<entryId>&dbid=0&repo=ROCHESTER` | Human document page |

The page also calls `GetOpenSettings`, `GetBreadCrumbs`, `CacheTagInfo`, `GetColumnInfo`, `GetMetaData`
(`FolderListingService.aspx`), `JavascriptStrings.aspx/GetAllStrings` and
`SharedService.aspx/SetTimeZoneOffset`; ingestion needs none of them.

`GetFolderListing2` body: `{"repoName":"ROCHESTER","folderId":<id>,"getNewListing":true,"start":0,"end":100,
"sortColumn":"","sortAscending":true}`. Response `data.results[]` has `name`, `entryId`, `extension`,
`type` (-2 document, folders otherwise) and `data[8]`/`data[9]` (created and modified, `M/D/YYYY h:mm:ss AM`);
`data.totalEntries` gives the count for paging with `start`/`end`.

Folders (`\*Public\Reports\Building Permit Reports`, id 3001428):

- `2026` (id 3591221): current year, April 2026 on (34 entries on 2026-12-06, latest `2026.09`).
- `*Archive` (id 3591220): one folder per year, 2002 to 2026 (2026 archive id 3474393 holds January to
  March). Year folder ids: 2002 3219581 to 2014 3219593 in order, 2015 3219595, 2016 3219596 to 2025 3219605
  in order.
- Each month has a `YYYY.MM Detail Report Spreadsheet` (`xls` up to at least 2015, `xlsx` by 2018; 2002 has
  PDFs only), plus PDF Detail (until March 2026), Monthly and Summary reports, which ingestion skips.

### Accela Citizen Access (status)

Base: `https://aca-prod.accela.com/ROCHESTER` (the old `aca.rochestermn.gov` host no longer answers).

| Endpoint | Use |
| -------- | --- |
| `GET {base}/Cap/CapHome.aspx?module=Building&TabName=Building` | Search form (ASP.NET WebForms) |
| `POST {base}/Cap/CapHome.aspx?module=Building&TabName=Building` | Postback: search, page, sort, and the CSV export |
| `GET {base}/WebService/AnnouncementService.asmx/GetAnnouncementOfSession` | Page setup |

The search is a WebForms postback (`__VIEWSTATE`, `__EVENTVALIDATION`): fill
`ctl00$PlaceHolderMain$generalSearchForm$txtGSStartDate` and `...txtGSEndDate` (MM/DD/YYYY; the masked field
rejects a value set without typing, "String was not recognized as a valid DateTime"), post the Search button,
then post `__EVENTTARGET=ctl00$PlaceHolderMain$dgvPermitList$gdvPermitList$gdvPermitListtop4btnExport` to get
`RecordList<YYYYMMDD>.csv` with every matching row (319 rows for 2026-12-01 to 2026-12-06). The grid shows 10
per page. Other search fields: permit number, permit type, street number range, street name, parcel number,
first and last name, business name. CSV columns: `Date`, `Permit Number`, `Permit Type`, `Status`,
`Address`, `Short Notes`.

## Size and freshness (2026-12-06)

- 2026.09 spreadsheet: 1,384 permits issued 2026-09-01 to 2026-09-30, 105 with no contractor. By type:
  Residential Trade 748, Residential Bldg 307, Commercial Trade 188, Multi-Family Trade 63, Commercial Bldg 45,
  Sign 15, Multi-Family Bldg 12, Demolition 3, Grading 2, FOG 1. 2018.01 had about 770.
- About 12,000 to 17,000 permits a year, so about 130,000 for 2018 to 2026 in xlsx; about 400 bytes a row,
  about 55 MB in D1.
- Published monthly, usually 4 to 6 days after the month ends (2026.04 on 2026-05-04), but October and
  November 2026 were not posted by 2026-12-06.
- Accela: about 50 applications and permits a day (319 in the first 6 days of December).

## Incremental fetch

`src/ingest/rochester-permits.ts` runs daily: it lists the root folder, `*Archive` and every year folder from 2018
(about 13 listings; folders have `type` 0 and their `entryId` is the folder id, checked live on 2026-12-06), then
fetches each `Detail Report Spreadsheet` (xlsx) not yet loaded or whose modified date (`data[9]`) changed, oldest
month first (a permit listed again keeps the row from the file modified last), and upserts by `Permit ID` with
`content_hash`, resuming mid-file across ticks. `source_as_of` is the file's modified date. A file never replaces a
permit, its contacts or its people_index rows written from a file with a later modified date, so a file read late
cannot undo a newer one; an earlier month whose file was modified later wins over a later month. Permits are never
marked removed, since each file holds one month's issued permits. The older `xls` files (BIFF) need a reader the
Worker does not have and are skipped. A spreadsheet without the expected header is skipped and counted in
`rows_skipped`, and it is not marked loaded, so each later pass tries it again until it reads; a permit with no ID or
a non-numeric date or valuation is skipped and counted. The cursor lists such a file under `skipped`. When it fails
again on a later pass, it also counts as read, so it alone never fails the run. A file that fails for the first time
counts in full, so a changed layout still fails the run. That failed run still saves the cursor, so the next pass
counts the report as a repeat.

A Worker can read the xlsx with no library: it is a zip of XML parts (`xl/sharedStrings.xml`,
`xl/worksheets/sheet1.xml`) deflated with method 8, which `DecompressionStream('deflate-raw')` inflates
(checked in a browser on 2026-12-06). Cell values: `t="s"` cells index the shared strings.

Accela status (later, optional): a daily date-range export of the last 14 days gives new applications and
status changes (`Application Submitted`, `Issued`, ...) before the monthly spreadsheet appears. It needs a
WebForms postback client (viewstate round trip), so build it only after the spreadsheets.

## Fields (Detail Report Spreadsheet)

Map columns by header text, not letter: the 2026 layout starts at column B with the header on row 5 and a
title in D2; the 2018 layout starts at column A with the header on row 2 and different names (in brackets).
Between them the city renames, misspells and re-cases headers from month to month (read from all 105 spreadsheets
on 2026-12-07: `Type of Permt`, `Category Level`, `Permit`, `Permit#`, `Address Info`, `EP VAL CON` for the
valuation, `Construction` for the contractor; 2021.01 starts in column B with `Sub Type Level`, `Alt ID`,
`EP FILTER` for the issue date and `Lic Prof`). `HEADERS` in `src/ingest/rochester-permits.ts` lists every name,
matched in any case.

| Field | Type | Notes |
| ----- | ---- | ----- |
| `Permit Type` [`Type of Permit`] | string | e.g. `Residential Trade`, `Commercial Bldg`, `Sign`, `Demolition` |
| `Category` | string | e.g. `Addition`, `Alteration`, `New`, `Electrical`, `Plumbing`, `Mechanical (HVAC)`; header has a trailing newline |
| `Alteration Description`, `Addition Description` | string | Usually empty |
| `Permit ID` [`Permit #`] | string | e.g. `R26-0243CB`: year, sequence, type suffix; the record ID |
| `Date of Issue` [`Issue Date`] | Excel serial date | 46266 = 2026-09-01 |
| `Parcel` | string(6) | Last 6 digits of the Olmsted County PIN; `HLCRPN` and similar placeholders when none |
| `Address` | string | `1821 SW RESTORATION RD, ROCHESTER, MN 55902` (quadrant before the street) |
| `Quadrant` | string | `NW`, `NE`, `SW`, `SE`, `S`, ... |
| `Construction Type Code`, `Principal Building Use`, `Occupancy` | string | Building permits only |
| `Valuation` | number | Job value |
| `Work Description` | string | Scope, may hold newlines |
| `Contractor` | string | Multi-line: company, contact person, street, city/state/ZIP; empty or `OWNER` when owner-pulled |
| `Owner` | string | Multi-line: name, street, city/state/ZIP; sometimes a contact, sometimes `*` |

## Join keys

- Parcel: Olmsted `county_pin` ends in the 6-digit `Parcel`. 4 of 4 checked on 2026-12-06 had exactly one
  Olmsted parcel in `open-parcels` with that suffix (`089065` → `641133089065`, state_pin
  `27109-641133089065`); owners agreed for 2 (Bear Creek Development Center, St Marys Hospital), 1 is a
  likely successor (Wells Fargo on a Northwestern National Bank parcel), 1 differed (a bank tenant on a
  Hy-Vee parcel). Ingestion stores neither `county_pin` nor `state_pin`, since the suffix is not a full PIN;
  `address_norm` moves the quadrant after the street (`1821 RESTORATION RD SW|ROCHESTER`), as parcels write it.
- Contractor: first line of `Contractor` (company name), free text with no license number; match to
  `dli-licenses` by normalized name (possible matches only).
- People: contractor company, contractor contact person and owner name go to `people_index` in their published
  roles (permit contractor, contractor contact, property owner).
- Accela `Permit Number` equals the spreadsheet's `Permit ID` (`R26-...`); `TEMP26-...` numbers are
  applications not yet given a permit number.

## Quirks

- Spreadsheets cover issued permits only; applications, status changes and finals are only in Accela.
- Headers carry trailing newlines (`Category\n`, `Parcel\n`).
- Owner addresses have double spaces (`1765  RESTORATION RD SW`).
- Accela type names have typos (`Electricial`).
