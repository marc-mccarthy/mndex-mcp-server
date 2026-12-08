# Maplewood Permits (Accela Citizen Access)

Created: 2026-12-06 · Last updated: 2026-12-07

The City of Maplewood runs its permits in Accela Citizen Access: `https://www.maplewoodmn.gov/ACA` redirects
to <https://aca-prod.accela.com/maplewood/Default.aspx>. Its Building module search needs no login and lists
every building, plumbing and mechanical record with type, address, status and description; each record's
detail page, which plain HTTP reads, adds the licensed professional, owner, job value and Ramsey parcel
number. Same Accela product as the status side of [rochester-permits](rochester-permits.md). Registry entry:
`maplewood-permits`.

## Terms

- `aca-prod.accela.com/robots.txt`: 404 (no rules), as checked for `rochester-permits`.
- `maplewoodmn.gov/robots.txt`: `Crawl-delay: 10` for all agents; disallows `/bids.aspx`, `/faq.aspx` and
  others only for named AI and SEO crawlers. The ACA redirect is not disallowed.
- City [copyright notice](https://maplewoodmn.gov/site/copyright): "content © 2006-2026 City of Maplewood and
  its representatives. All rights reserved." No reuse or bot clause. Accela pages show no terms.

Result: `automation_allowed: unclear`, `cost_model: free`. Better route: a permit export or written OK to
republish from the city; row in `docs/access-options.md`.

## Endpoints

Base: `https://aca-prod.accela.com/maplewood` (paths also answer under `/MAPLEWOOD`).

| Endpoint | Use |
| -------- | --- |
| `GET {base}/Default.aspx` | Home; modules Building, Licenses, Planning, Fire |
| `GET {base}/Cap/CapHome.aspx?module=Building&TabName=Building` | Search form (ASP.NET WebForms) |
| `POST {base}/Cap/CapHome.aspx?module=Building&TabName=Building` | Postback: search, page, sort, CSV export |
| `GET {base}/Cap/CapDetail.aspx?Module=Building&TabName=Building&capID1=<>&capID2=<>&capID3=<>&agencyCode=MAPLEWOOD` | One record's detail page |

The search is an ASP.NET WebForms postback: GET the form, then POST every form field back (viewstate, the
`ACA_CS_FIELD` token that matches the `ACA_CS_KEY` cookie, the checked radio and each select's chosen option)
with `txtGSStartDate`/`txtGSEndDate` as MM/DD/YYYY and `__EVENTTARGET=ctl00$PlaceHolderMain$btnNewSearch`. The
POST must carry `Referer` and `Origin` headers; without them Accela redirects to `Error.aspx` ("Potential
cross-site request forgery attacks"). A plain postback returns the whole page; the browser's partial
(`__ASYNCPOST`) form returns the same grid in an MS AJAX delta. The dates filter by the date a record was
opened; the range defaults to the last ten years, and start dates before 1995 redirect to `Error.aspx`. Other
fields: permit number, permit type, contractor license type and number, first and last name, business name,
street number range, street name, parcel number.

The grid shows 10 per page, labels counts above 100 as "100+" (not a cap: 103 records came back for
2026-11-23 to 2026-12-07) and pages by posting the form back with `__EVENTTARGET` set to the target of its
`Next >` link; the last page has no such link. An empty search shows "Your search returned no results". The
`Download results` postback, then `GET {base}/Export2CSV.ashx?flag=256` in the same session, returns
`RecordList<YYYYMMDD>.csv` (`samples/maplewood-permits/RecordList20261207.csv`) with the grid's columns but no
detail link.

## Fields

Grid row (`samples/maplewood-permits/search-results-delta.txt`, `search-results-snapshot.yml`): Date (opened,
MM/DD/YYYY), Record Number (`BLD-26-03192CB`, `TIH-26-0404` for truth-in-housing), Record Type (`Commercial
Alteration`, `Residential Plumbing`, `Residential Mechanical`, `Residential New Building`), Project Name (work
type, sometimes with the business: `Alteration - Lakeview Commons`), Address (full, with city and ZIP; the
street direction comes first, `1705 North Atlantic Street`), Status (`Submitted`, `Plan Review`, `Fees Due`,
`Ready to Issue`, `Issued`, `Final`, `Finaled`, `Expired`, `Canceled`, `Filed`), Description (staff notes can
be appended), and the detail link with `capID1`-`capID3`. A temporary online application (`26TMP-003317`) has
no detail link and no status.

Detail page (`samples/maplewood-permits/capdetail-BLD-26-03192CB.html`, `capdetail-BLD-26-03166RE.html`):
`Record Status`, Work Location, Licensed Professional (name, address lines, then license type and number split
by two spaces: `Class A Electrical Contractor  EA807196`; `NEED CITY LICENSE OR INFO` / `General  00-00000`
when not yet known), Project Description, Owner (name and mailing address), Job Value (`$25,000.00`, absent on
some electrical records), Parcel Number (12-digit Ramsey PIN) with block, lot and subdivision. No issue,
final or expiry date.

## Size and freshness (2026-12-07)

- Records opened 2026-12-04 were listed on 2026-12-06; 103 records were opened 2026-11-23 to 2026-12-07, 77 in
  the week of 2026-06-01.
- Records start in January 1999 (`BL-99-00097` on 1999-01-29, `BL-99-03330` by year end); 1995 to 1998 return
  none. Record numbers reach `BLD-26-03194` in 2026, so about 3,500 a year and about 90,000 in all.

## Incremental fetch

`src/ingest/accela-permits.ts`, with `src/ingest/maplewood-permits.ts` as the site config, searches one week
of opened dates at a time and pages each week's grid. A record's detail page is fetched only when its grid row
(type, project name, description, status, opened date, address) is new or changed. Daily it searches the last
30 days; every 30 days the last year; the first load goes back to 1999-01-01, at most 400 detail pages a run.

## Join keys

- Parcel: Parcel Number is the 12-digit Ramsey PIN; `state_pin = '27123-' || PIN`. The one checked
  (252922210008) matched `metrogis-parcels` with the same address and owner.
- Contractor: Licensed Professional name and license number to `dli-licenses`. The numbers have DLI's shape
  (`EA807196`, `CR807184`; DLI writes `QI126001`), so `contractor_license_number` and the people_index
  `shared_key` hold them as published.
- Address: `address_norm` moves the leading direction last (`1705 ATLANTIC ST N|MAPLEWOOD`), as the owner's
  address and the parcels write it.
- People: owner and licensed professional names go to `people_index` in their published roles.
- Record Number with the city.

## Quirks

- Placeholder licensed professional `NEED CITY LICENSE OR INFO` until staff fill it; skip it.
- Descriptions carry staff notes (`**Waiting for bldg permit approval 12/4 -JS**`), so a note change refetches
  the record's detail page.
- Only the first licensed professional is read; the page hides any others behind "View Additional Licensed
  Professionals".
