# Rochester Licenses (Accela Citizen Access)

Created: 2026-12-07 · Last updated: 2026-12-07

The Licenses module of the City of Rochester's Accela Citizen Access site
(<https://aca-prod.accela.com/ROCHESTER/Cap/CapHome.aspx?module=Licenses&TabName=Licenses>), the same site
`rochester-permits` names for permit applications. The search is public. It has one license type, `R Rental Housing`
(`Licenses/City of Rochester/Rental Housing/NA`); Rochester's liquor, tobacco and other business licenses are not in
the public search. Registry entry: `rochester-licenses`.

## Terms

Same as `rochester-permits`: no terms of use, reuse or bot clause on the city site or Accela; footer
"© 2026 City of Rochester"; `aca-prod.accela.com` has no robots.txt. Result: `automation_allowed: unclear`,
`cost_model: free`. Better route: a rental license export, or a written OK to republish, from the city; row in
`docs/access-options.md`.

On the afternoon of 2026-12-07 a record's `CapDetail.aspx` page answered HTTP 403 with a Cloudflare "Just a moment..."
challenge (the search page still answered 200), after detail pages had loaded that morning; the run fails on it and
retries in 6 hours. MNdex does not work around the challenge.

## Endpoints

| Endpoint | Use |
| -------- | --- |
| `GET/POST https://aca-prod.accela.com/ROCHESTER/Cap/CapHome.aspx?module=Licenses&TabName=Licenses` | Search form and WebForms postbacks (search, next page, `Download results` CSV) |
| `GET https://aca-prod.accela.com/ROCHESTER/Cap/CapDetail.aspx?Module=Licenses&TabName=Licenses&capID1=…&capID2=…&capID3=…&agencyCode=ROCHESTER` | One license record; a plain GET with no session works |

The general search takes a license number (exact; the prefix `R26-` finds nothing), license type, a start and end
date (default 01/01/1994 to today), and an address (number range, street name, type, direction, parcel, city).
Checked in a browser session (Playwright) on 2026-12-07: a street search for `Broadway` answers "Showing 1-10 of
100+" (`samples/rochester-licenses/results-page1.html`, the UpdatePanel response). Two searches with dates typed into
the masked date boxes went to Accela's error page, as typing dates did on Maplewood; the permit reader posts the
date fields directly, so the ingest does the same and runs one short date window at a time.

## Fields

Result grid (span ids `ctl00_PlaceHolderMain_dgvPermitList_gdvPermitList_ctlNN_*`): `lblUpdatedTime` (date),
`hlPermitNumber` (detail link with `capID1`-`capID3`), `lblPermitNumber1` (license number, `R25-0240H`), `lblType`
(`R Rental Housing`), `lblStatus` (`Issued` and others), `lblAddress` (with unit), `lblExpirationDate`,
`lblShortNote`. There is no DBA (`lblProjectName`) column.

Detail page (`samples/rochester-licenses/detail-R25-0240H.html`): record status, project description (`CONDO, UNIT
908`), owner (name and mailing address), Related Contacts (`Manager information` with a person, management company and
address; `Property Owner information`), application data (building type, term of certificate in years, variance,
owner occupies one unit, number of units, in-compliance date, next inspection date) and parcel (`Parcel Number:080524`,
block, lot, subdivision).

## Size and freshness (2026-12-07)

- Not measured: the grid caps at 100+. The Broadway rows were issued between 2023 and 2025 and expire two years out,
  so the list is current.

## Ingestion

`src/ingest/rochester-licenses.ts`, daily: a site file over `src/ingest/accela-licenses.ts` with a `readDetail` for
this site's detail page. One week of opened dates at a time from 2010-01-01 (unchecked; the form defaults to 1994),
the grid rows, and the detail page only for a new row or one whose grid columns changed (at most 400 a run). A
change seen only on the detail page (a new manager) is picked up when the grid row next changes. Mapped to
business_licenses as in `docs/schema/normalized.md`. Parcel: `state_pin` by `address_norm` at write time, with the
grid's leading quadrant (`220 S BROADWAY AVE`) moved last as parcels write it; the detail's 6-digit parcel number
(the last 6 digits of the Olmsted county PIN) is kept in `details`.

A search that finds exactly one record redirects to that record's `CapDetail.aspx` page instead of a grid
(2010-03-12 to 2010-03-18 finds only `R10-0064H`, checked 2026-12-07). The pass then searches again a week wider,
later weeks first and then earlier ones within the pass, up to 8 times (`MAX_WIDENINGS` in
`src/ingest/accela-permits.ts`, so every Accela source does the same); records already stored are not fetched
again. A window that still finds one record is skipped and counted in `rows_skipped`.

## Join keys

- Parcel: `address_norm` (as `rochester-permits`); the 6-digit parcel suffix narrows an Olmsted match.
- Owner and manager company names (`name_norm`) to parcels' owners and other licenses (possible matches).
