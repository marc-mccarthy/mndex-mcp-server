# Brooklyn Park Building Permits

Created: 2026-12-06 · Last updated: 2026-12-06

Permits issued by the City of Brooklyn Park (Building Inspections), from two monthly PDF reports on the
[Building Permit Reports](https://www.brooklynpark.org/building-permits-and-inspections/building-permit-reports/)
page, plus the live Tyler New World eSuite public search. Registry entry: `brooklyn-park-permits`. The city's
bids are `brooklyn-park-bids`.

- **Monthly Permit Valuation Report** (the ingestion source): every permit issued in the month, grouped by
  permit type, with status, created date, "Issued To" (usually the contractor company; a person's name for
  owner-pulled permits), service address, fees paid, square footage and improvement value.
- **Monthly Permit Event Report**: the month's "Permit Issued" events with date, permit type, permit number,
  address, the staff user (or `esuite`) and a free-text comment, which is the only scope text. Joined to the
  valuation report by permit number.
- **eSuite public search** (`https://nwesuite.brooklynpark.org/eSuite.Permits/`): search by permit type,
  number or address; "Only permits that have been issued or completed will display". A type search returns
  at most 100 permits, oldest first (Deck - Residential starts at 2012), so it cannot list new permits. Useful
  later for one address's history.

## Terms

- [Terms of Use](https://www.brooklynpark.org/terms-of-use/): "All text and images are property of the City of
  Brooklyn Park, Minnesota unless otherwise noted. All rights reserved. Any reuse or republishing of the text
  or images on this site without prior written consent of the City of Brooklyn Park, Minnesota is
  prohibited." No bot, scraping or automated-access clause.
- `www.brooklynpark.org/robots.txt`: `User-agent: *` disallows only event-calendar paths (`/events/*/page/`,
  `/events/map/`, `/events/list/`, `?tribe-bar-date=`, `?eventDisplay=`, `?posts_per_page=`); `/wp-content/`
  and the reports page are allowed. `nwesuite.brooklynpark.org/robots.txt` returns 404.
- eSuite footer: "© 2026 City of Brooklyn Park".

Result: `automation_allowed: unclear` (reuse needs written consent, no bot clause), `cost_model: free`, as for
`brooklyn-park-bids`.

## Endpoints

| Endpoint | Use |
| -------- | --- |
| `GET https://www.brooklynpark.org/wp-json/wp/v2/pages?slug=building-permit-reports&_fields=id,modified_gmt,link,content` | Page id 31774, `modified_gmt` (2026-12-02T23:02:48 on 2026-12-06) and the report links in `content.rendered`: what ingestion reads daily |
| `GET https://www.brooklynpark.org/building-permits-and-inspections/building-permit-reports/` | Report links (also in the REST `content.rendered`) |
| `GET https://www.brooklynpark.org/wp-content/uploads/<YYYY>/<MM>/<name>.pdf` | One monthly report |
| `GET https://nwesuite.brooklynpark.org/eSuite.Permits/AdvancedSearchPage/AdvancedSearch.aspx?permitNumber=&permitType=<id>&serviceAddress=` | eSuite search results (HTML, 10 per page, max 100) |

File names vary (`November-2026-PermitValuationReport-2026-12-02T141316.406.pdf`,
`MAR-2026-PERMIT-VALUATION-RPT-1.pdf`, `PermitEventReport-October-84.pdf`); classify a link as valuation or
event by `Valuation` or `Event` in the name, and read the month from the link text. The page lists January
2025 to November 2026; September 2026 is missing for both reports.

## PDF format

SQL Server Reporting Services 14 PDFs (`/Producer (Microsoft Reporting Services PDF Rendering Extension
14.0.0.0)`), text not scanned: 16 FlateDecode streams, WinAnsi fonts plus one Identity-H font with a
ToUnicode map. A Worker can inflate the streams with `DecompressionStream('deflate')` and read the text
operators; the Identity-H font needs its ToUnicode map.

Valuation report (11 pages for November 2026): header `Permit Number | Status | Created Date | Issued To |
Service Address | Fees Paid | Square Footage | Improvement Value`, repeated on every page. Rows are grouped
under `Permit Type <code> - <name>` (codes seen: `BPNPC-R`, `BPPC-C`, `BPPC-C-ASSIST`, `BPPC-R`, `RRW`), each
group closed by `Totals <n>` and `Average` lines; the last page ends with `Grand Totals 181 $43,466.56
91,055.10 $2,884,723.18`. Service Address and long Issued To values wrap to a second line.

| Field | Type | Notes |
| ----- | ---- | ----- |
| Permit Number | string | `YYYY-NNNNNNNN` (`2026-00005248`); unique id, same as eSuite and the event report |
| Status | string | `Permit Issued`, `Permit Complete` |
| Created Date | date | `MM/DD/YYYY`; application date, can be months before issue (08/28/2026 for a November permit) |
| Issued To | string | Contractor company, often with `DBA`; or the owner's name (`KESKE, LAURA T (HAGEN)`) |
| Service Address | string | Street, then `BROOKLYN PARK, MN <zip>` on the next line |
| Fees Paid | money | |
| Square Footage | number | `1.00` or `.00` when not given |
| Improvement Value | money | |
| Permit Type | string | From the group heading |

Event report (5 pages for November 2026): `Event Date | Permit Type | Permit/App Number | Address | User |
Comments`, under `Event Type Permit Issued`, with `Event Date 11/01/26 - 11/30/26` as the range. Event Date
(M/D/YYYY) is the issue date; Comments is the scope. The User column names city staff; do not store it.

Counts: 181 permits in November 2026 ($2.9 million in improvement value). The reports cover building, deck,
roof, siding and window permits; plumbing and mechanical permits were not seen. About 150 to 250 a month, so
about 4,000 for 2025 to 2026.

## Ingestion notes

- `src/ingest/brooklyn-park-permits.ts`, daily. It reads the REST page's `content.rendered` (one request), pairs
  each month's valuation and event links by link text, and loads every month whose valuation report it has not
  loaded yet; the cursor lists loaded months, so a month posted late (September 2026) is still read. A month with
  no event report yet loads without issue dates or scope and stays off the loaded list, so it is read again daily
  until its event report appears. Two reports of one kind for the same month stop the run with an error. Each PDF's text comes from `src/ingest/pdf.ts`; cells go to
  columns by the header's x positions, wrapped Issued To lines are joined, and the city line of the address is
  dropped. A valuation report must list as many permits as its `Grand Totals` count. Each permit is upserted by
  permit number with `content_hash`: `permit_type` from the group heading, `applied_on` from Created Date,
  `issued_on` and `description` from the first `Permit Issued` event, fees and improvement value in cents. Square
  footage and the event report's User column are not stored.
- A loaded month is not read again, so a report replaced after loading is not picked up, and later status
  changes (`Permit Issued` to `Permit Complete`) are not seen.
- Join keys: Service Address to `metrogis-parcels` (Hennepin) by normalized address (not checked); Issued To
  to `dli-licenses` by normalized company name (no license number in the report).
- Issued To holds people's names on owner-pulled permits: store as published, with source and as-of date
  (HARD RULE 6), and add them to people_index in their role.
