# Blaine Permits

Created: 2026-12-06 · Last updated: 2026-12-10

The City of Blaine runs permits, planning cases, business and rental licenses and contractor licenses in
iMS (Intuitive Municipal Solutions, LLC) at <https://blaine.ims16.com/ims>, linked from the city site as
`https://blainemn.gov/iMS`. A Guest sign-in (no account) opens a public search with a CSV export. Registry
entry: `blaine-permits`. The city's bids are `blaine-bids`.

## Guest search and export

The guest home page offers Search Permits (`Find3?cat=Permits`), Permit Reports (`Reports?cat=Permits`:
Permit Activity, Permits Issued By Subtype and Property Type, a valuation bar chart; totals only), Search
Planning Projects (`cat=Approvals`), Business/Rental Licenses (`cat=Licenses`), Locations (`cat=Locations`),
a property map (`ESRI/DisplayMap`) and Contractor Licenses (`cat=Pros`).

Permit search criteria: Address, Applicant Name, Closed Date, Completed Date, Contact Name, Contractor Name,
County, Description, Email Address, Expiration Date, Finaled Date, Flags, Issued Date, Issued Permits Only,
Linked Address, Milestone, Owner Address, Owner Name, Permit Number, Permit Subtype, Permit Type, Permit
Variant, Phone Number, Receipt Number, Subdivision, Submitted Date, Transaction Number, Zip Code. Date
criteria take a preset (Today, Last Month, ...) or `Custom` with `DateStart` and `DateEnd` (`yyyy-mm-dd`).

Results show 14 rows a page (Record No, Address, Type, Milestone, Description, Applicant), each linking to
`Base/Details?EncrID=<n>`. The Download button posts the stored search to `Find3/Find3Export`, which
redirects to a CSV of every match, not just one page.

The whole flow works over plain HTTP with a cookie jar (tested with curl on 2026-12-06):

1. `GET /ims/Account/Anonymous?returnUrl=%2Fims` sets the guest session cookies; the page has a
   `__RequestVerificationToken` hidden input.
2. `POST /ims/Find3?cat=Permits` (form-encoded) with the token and
   `find3SearchCriteria[0].find3Definition.cat=Permits`, `...find3Definition.PromptType=1`,
   `...find3Definition.StoredProcedureName=dbo.iMSFind3PermitsIssuedDate`, `find3SearchCriteria[0].DateRange=Custom`,
   `find3SearchCriteria[0].DateStart` and `DateEnd`. Returns 302 to `/ims/Find3/Results?cat=Permits`.
3. `GET /ims/Find3/Results?cat=Permits` (needed before the export; the export alone 302s with no file). It
   shows `Page 1 of <n>` and a fresh token.
4. `POST /ims/Find3/Find3Export?cat=Permits` with `cat=Permits`, `sortOrder=baseno_desc`,
   `AddrSearchEncrID=` and the token. Returns 302 to `/ims/SearchExport.csv?cat=Permits&CurrentUserId=<guest
   GUID>`.
5. `GET` that URL: `text/csv`, no Content-Disposition.

## CSV fields

| Field | Type | Notes |
| ----- | ---- | ----- |
| SearchDateAndTime | text | Export time (`Dec  6 2026 12:21PM`), the same on every row; not the issue date |
| RecordNumber | text | Permit number: `B26-02453` (building), `PL26-0133` (sign), `HM26-0028` (hydrant); older records `B18-008120`, `PL20-000013` |
| Type | text | `BLDG - Residential`, `BLDG - Commercial`, `Fire`, `Sign Permit`, `Hydrant Use Permit` |
| SubType | text | `New Single Family Home`, `Deck Only`, `Plumbing`, `Mechanical/HVAC`, `Tenant Finish (new tenants)`, `Remodel`, `Certificate of Occupancy`, `Permanent`, ... |
| Milestone | text | `Issued`, `Finaled`, `Cancelled`, `Returned` (older records upper case) |
| Address | text | Street with unit (`10909 Austin St NE # 180`) |
| City | text | `Blaine` |
| County | text | `Anoka` or blank (Blaine spans Anoka and Ramsey counties) |
| Applicant | text | Usually the contractor company; a person's name for owner-pulled permits |
| Description | text | Free-text scope (`Tenant Finish - Royal Roots Dispensary`) |

The CSV has no issue date, contractor license number, valuation, owner or parcel. Searching one issued
day at a time gives each row's issue date. The detail page adds the milestone date (`Issued 11/06/2026`),
title, charges and payments, contacts by role (Applicant, Contractor, Owner or Business Owner), reviews with
dates, requested files and type-specific permit data. The November 2026 export has no electrical permit
type; where Blaine's electrical permits are issued was not checked.

## Volume

- Issued 2026-11-01 to 2026-11-30: 433 permits (31 result pages, 66,262-byte CSV): BLDG - Residential 353,
  BLDG - Commercial 46, Fire 20, Sign Permit 13, Hydrant Use Permit 1.
- Issued 2020-01-01 to 2020-01-31: 340 permits (25 pages), so history goes back at least to 2020; earlier
  years were not tried.
- About 4,000 to 5,000 permits a year.

## Terms

- iMS: no terms of use or privacy link on the guest pages or `ims16.com`; footer "© 2026 - Intuitive Municipal
  Solutions, LLC". `https://blaine.ims16.com/robots.txt` returns 404.
- City site footer (`/site/copyright`): "All content © 2006-2026 Blaine, MN and its representatives. All
  rights reserved." No reuse, bot or scraping clause.
- `www.blainemn.gov/robots.txt` sets `Crawl-delay: 10` for `User-agent: *` and lists ClaudeBot among AI
  crawlers with path disallows; it does not cover the iMS host.

Result: `automation_allowed: unclear` (no terms, all-rights-reserved city footer), `cost_model: free`.

## Ingestion

`src/ingest/blaine-permits.ts` runs daily: one guest sign-in, then for today and each of the 30 days before it
steps 2 to 5 with `DateStart = DateEnd = <day>`, upserting by RecordNumber with `issued_on = <day>` and content_hash.
The first load backfills the 365 days before today the same way. The sign-in page's token serves every search in the
session; the export uses the results page's token. The search POST redirects to the results page, which
the cookie jar follows, so step 3 is that redirect; a day with no permits answers the search page itself
with "No Results Found. Please Try Again." and has no export.

The export always redirects to the same `SearchExport.csv` URL within one session (the guest GUID changes only
with a new sign-in). A Worker's `fetch` reads through Cloudflare's cache even for a site not on Cloudflare, and
Cloudflare caches `.csv` by default (120 minutes when the origin sends no `Cache-Control`, as iMS does not), so every
day after the first in a session can get the first day's file back. The source fetch (`src/ingest/fetch.ts`)
therefore sends every request with `cache: 'no-store'`, which the cookie jar keeps on each redirect hop. Production failed on 2026-12-09 with "the
export for 2025-12-10 has 19 permits, the search showed 11 on page 1 of 1". Live check on 2026-12-09, one session
at production pacing, straight from the origin: 2025-12-08 showed 14 links on "Page 1 of 2" and a 15-row CSV,
2025-12-09 14 links on 2 pages and 19 rows, 2025-12-10 11 links on one page and 11 rows. So 19 is the 2025-12-09
file: the backfill had resumed at 2025-12-09, and a failed run keeps its saved cursor, so every retry hit the same
day. A cached file whose size fits the next day's page range passes the count check, so before the fix such a file
could be stored under the wrong day.

Checks: the export's row count must fit the results page: equal to the permit links on page 1 when there
is one page, else within the range "Page 1 of N" allows at that page size (14). Live check on 2026-12-06:
2026-11-24 had 12 links and a 12-row CSV (1,800 bytes); 2026-11-03 showed "Page 1 of 2"; Sunday
2026-11-29 answered "No Results Found". A search that finds one permit opens that permit's page instead of a
list (its `<form action>` is `/ims/Base/Details?EncrID=...`, where a list's is `/ims/Find3/Results`); that page
counts as one permit, since it names its own link five times and also links its location record. Live check on
2026-12-09: 2025-12-21 opened B25-04629's page with a 1-row CSV; 2025-12-10 listed 11 links with an 11-row CSV.
Before this, the one-permit day 2025-12-21 failed the whole run ("the export for 2025-12-21 has 1 permits, the search
showed 5"). Every record number page 1 shows (`<i class="fas fa-building "></i>&nbsp;B26-04884` in each row's link,
`shownNumbers`) must also be in the export, so a file from another day whose size happens to fit the range fails
the day; a one-permit page is not checked this way. `samples/blaine-permits/results-2026-12-08-page-1.html` is a real
page 1 of 3 (14 permits, B26-04884 to B26-04901), its session tokens replaced with `session-token` and its guest key with zeros.

The export does not escape quotes inside unquoted fields: 2026-12-08 has nine descriptions ending `1" Water Meter`.
`src/ingest/csv.ts` opens a quoted field only at a field's first character, so the inch mark stays text. Before this,
each `1"` swallowed the next rows: 2026-10-30 and 2026-11-13 stored ten permits with the next row inside their
description and dropped the permits after them, and 2026-12-08 read 10 of its 33 rows and failed the run.

Mapping: Milestone to status (Issued, Finaled, Cancelled, Expired, in any case, also before " - ", so "Issued - 180
Day Extension" is `issued` and "Finaled - Pending Escrow" is `finaled`; Returned, Approved, Closed No Final and others
are `other`), with the raw value in `status_raw`; `migrations/0023_blaine_milestones.sql` fixed the rows stored
before; County `Anoka` to 27003, `Ramsey` to 27123; a blank County (most rows) takes the one county of the
parcels at the address (`address_norm`), else null, looked up at write time and left out of the hash, and
`migrations/0026_blaine_permit_counties.sql` filled the rows stored before;
Applicant to `contractor_name` and an `applicant` contact with a `permit_applicant` people_index row.
Milestone changes show up only while the 30-day window still covers the issue day. Detail pages
(contractor role, owner) are not read.
