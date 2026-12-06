# Blaine Permits

Created: 2026-12-06 · Last updated: 2026-12-06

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

## Ingestion notes

Daily: guest sign-in, then for each day of the last 7 days run steps 2 to 5 with `DateStart = DateEnd =
<day>` and upsert by RecordNumber with `issued_date = <day>` and content_hash. Milestone changes (Finaled,
Cancelled) appear on later searches only if the issue-date window still covers the permit; a weekly
`Finaled Date` search for the last 7 days catches finals. Backfill one day per request at the pacing delay.
Detail pages (contractor role, owner) only for permits a tool asks about, or a later chunk.
