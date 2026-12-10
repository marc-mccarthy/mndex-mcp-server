# Moorhead Building Permits

Created: 2026-12-06 · Last updated: 2026-12-10

New-home permits and monthly permit totals from the City of Moorhead Building Codes Division, published as
PDFs in a monthly "Building & Housing Update" news post. Registry entry: `moorhead-permits`, status
`verified`. The city's RFPs are `moorhead-bids`.

## Access

The site is GovStack (Umbraco) and answers plain HTTP with no bot check. PDFs sit on the GovStack CDN
(`media-001-us.cdn.govstack.com/moorheadmn-003-us/media/<8-char id>/<name>.pdf`, also served at
`www.moorheadmn.gov/media/<id>/<name>.pdf`). The id is random, so find each PDF from its post.

1. `GET https://www.moorheadmn.gov/news/building-and-housing/`: the category list, newest first. On
   2026-12-06 it held the update posts for January to October 2026 (no November post yet).
2. `GET /news/posts/<slug>/`: one post per month. Slugs vary (`october-2026-building-housing-update`,
   `building-housing-update-2` for September, `may-building-housing-update`), so follow the list links. Each
   post links "<year> year-to-date Building Permit Valuation Report" (`<month>-bpv-<year>.pdf`) and
   "<year> year-to-date New Homes Report" (`<month>-new-homes-<year>.pdf`).

There is no online permit portal: applications are PDF forms on the
[Building Permits](https://www.moorheadmn.gov/property-services/building-and-home-improvement/building-permits/)
page. The "Permit History" page sends visitors to moorheadproperty.org (sales and permit history per
property), which first shows a disclaimer the user must accept with a "Yes" postback. DECISION
(`docs/progress.md`): not accepted, as that is agreeing to terms (HARD RULE 3); listed in
`docs/access-options.md`.

## New Homes report

October 2026 (`october-new-homes-2026.pdf`, 101,436 bytes, 2 pages, text PDF): "MEMORANDUM, November 2,
2026, RE: New Home Construction from 01/01/2026 - 10/31/2026". Year to date, so each month repeats the
earlier rows. Sections in order: SINGLE FAMILY DETACHED (58 rows), SINGLE FAMILY ATTACHED (3), DUPLEX,
TOWNHOMES, THREE AND FOUR FAMILY APARTMENTS, MULTI-PLEX APARTMENTS (empty in 2026).

| Field | Type | Notes |
| ----- | ---- | ----- |
| # | integer | Row number within the section; `*82` marks a permit updated since the last report, explained by a `*Updated` note under the table (December 2025) |
| DATE | date | `MM/DD/YY` issue date |
| PERMIT NUMBER | text | `PBYY-NNNN` (`PB26-0084`); the city's building permit number |
| CONTRACTOR | text | Builder as entered, upper case; an owner-builder shows as `SELF (<LAST> <FIRST> & <FIRST>)` |
| ADDRESS | text | Street address, no city or ZIP (`2415 37 AVE S`) |
| PARCEL NUMBER | text | Clay County parcel, `58.NNN.NNNN` (58 is Moorhead) |
| LEGAL DESCRIPTION | text | Plat, block and lot; attached homes give the plat only |
| VALUATION | money | `$265,000.00` |

## Building Permit Valuation (BPV) report

October 2026 (`october-bpv-2026.pdf`, 141,793 bytes, 5 pages): year-to-date counts and valuations by month,
with the two prior years for comparison. No permit-level rows.

- Page 1, summary: per month, Residential Remodel (434), Commercial Remodel (437), Garages (438),
  Residential new (page 2), Commercial new (page 3), Move/Demo count, Total Permits and Total Valuation
  (2026 to October: 1,888 building permits, $51,493,415).
- Page 2, new residential by census code (101 single family detached to 213/214 hotels and dorms), plus
  units constructed per year back to 2007.
- Pages 3A and 3B, new commercial by code 318 to 329, per month.
- Page 4, all trades: building, mechanical, plumbing and sign permit counts, valuation, revenue and state
  surcharge per month (2026 to October: 2,615 permits, $488,789.44 revenue).

## Terms

- [Website Copyright and Licensing](https://www.moorheadmn.gov/government/city-administration/website-copyright-and-licensing/):
  "This site is Copyright © City of Moorhead. All rights reserved." and "This website and its contents,
  unless otherwise specified or owned by another entity, are licensed under the Creative Commons
  Attribution-ShareAlike 3.0 Unported License." "This license allows for you to copy, distribute and create
  derivative works from this content, as long as: You provide proper attribution to the City of Moorhead; If
  you alter, transform or build upon this work, you may distribute the resulting work only under a license
  identical to this one." "These requirements can be waived by requesting permission."
- `robots.txt`: `User-agent: *` with `Disallow:` only `/bin/`, `/config/`, `/install/`, `/umbraco/`,
  `/views/`.
- moorheadproperty.org disclaimer: "the City of Moorhead shall not be liable for any damages arising out of
  the use and/or access to the service", then "I understand and accept the above statement?" Yes/No.

Result: `automation_allowed: yes`, `cost_model: free` (CC BY-SA allows commercial use). Share-alike would
apply to MNdex's derived Moorhead data, so `docs/access-options.md` asks for a waiver.

## Volume and incremental fetch

- New homes: 61 permits in 2026 to October; 105 new residential permits in 2025, 71 in 2024 (BPV page 2).
- Ingestion (`src/ingest/moorhead-permits.ts`) checks daily: it reads every page of the news list (page 2
  held only the December 2025 post on 2026-12-06), opens each update post not loaded before, oldest first,
  and loads its New Homes PDF through `pdf.ts`, upserting by PERMIT NUMBER with content_hash. A post with no
  New Homes link is marked done. Nothing is marked removed, since each report is year to date. Each cell is
  its own string; the headings are centered, so the contractor and address columns split halfway between
  the CONTRACTOR and ADDRESS headings, and the parcel number (found by its shape) splits the address from the
  legal description. `source_as_of` is the memo date, or empty when the memo has none. An owner-builder
  (`SELF (<names>)`) is stored as the permit's owner, not its contractor. A starred row number is read like any
  other, and a note line that starts with `*` is left out. A report with any other line it cannot place is skipped
  and counted in `rows_skipped`, and its post is not marked loaded, so each later pass tries it again (the last post
  of a year has no later post that repeats its permits); a permit with an unreadable date is skipped and counted.
  The cursor lists such a post under `skipped`. When it fails again on a later pass, it also counts as read, so it
  alone never fails the run. A report that fails for the first time counts in full, so a changed layout still fails
  the run. That failed run still saves the cursor, so the next pass counts the report as a repeat. A post cut short
  by the budget is kept as the cursor's `partial` and read again from its start, without counting its unreadable rows
  again. A report read
  late never replaces a permit, its contacts or its people_index rows written from a report
  with a later memo date; when either memo has no date, the later load wins.
- BPV: optional; store month totals if a tool needs city-level trends.

## Join keys

- PERMIT NUMBER (city).
- PARCEL NUMBER to `open-parcels` (Clay County is opted in): `58.623.0400` is state_pin `27027-58-623-0400`,
  checked on 2026-12-07 against two October 2026 rows.
- ADDRESS to parcels by normalized street address.
- CONTRACTOR to `dli-licenses` by normalized name (no license number in the report).
