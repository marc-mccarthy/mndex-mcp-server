# Maplewood Permits (Accela Citizen Access)

Created: 2026-12-06 · Last updated: 2026-12-06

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

The search is the same WebForms postback as Rochester's (viewstate, typed MM/DD/YYYY start and end dates,
Search button, then the `Download results` export postback). The date range defaults to the last ten years.
Other fields: permit number, permit type, contractor license type and number, first and last name, business
name, street number range, street name, parcel number. The grid shows 10 per page and labels counts above 100
as "100+". The export click did not save a file in the Playwright session; Rochester's identical export
returned a `RecordList<YYYYMMDD>.csv`.

## Fields

Grid row (`samples/maplewood-permits/search-results-snapshot.yml`): Date (opened, MM/DD/YYYY), Record Number
(`BLD-26-03192CB`), Record Type (`Commercial Alteration`, `Residential Plumbing`, `Residential Mechanical`,
`Residential New Building`), Project or work type (`Alteration`, `New Construction`), Address (full, with city
and ZIP), Status (`Submitted`, `Plan Review`, `Issued`), Description (staff notes can be appended), and the
detail link with `capID1`-`capID3`.

Detail page (`samples/maplewood-permits/capdetail-BLD-26-03192CB.html`): `Record Status`, Work Location,
Licensed Professional (name, license type and number; `NEED CITY LICENSE OR INFO` / `00-00000` when not yet
known), Project Description, Owner (name and mailing address), Job Value (`$25,000.00`), Parcel Number
(12-digit Ramsey PIN) with block, lot and subdivision.

## Size and freshness (2026-12-06)

- Records opened 2026-12-04 were listed on 2026-12-06; more than 100 records were opened 2026-11-01 to
  2026-12-06.
- Record numbers reach `BLD-26-03194`, so about 3,200 building-module records in 2026 so far (about 3,500 a
  year). History depth not measured.

## Incremental fetch

Daily: search the last 14 days by date, export the CSV (or page the grid), and fetch the detail page for each
new record and each record whose status changed. It needs a WebForms postback client, like Rochester's Accela.

## Join keys

- Parcel: Parcel Number is the 12-digit Ramsey PIN; `state_pin = '27123-' || PIN`. The one checked
  (252922210008) matched `metrogis-parcels` with the same address and owner.
- Contractor: Licensed Professional name and license number (type `General` here; whether it is a DLI number is
  not confirmed) to `dli-licenses`.
- People: owner and licensed professional names go to `people_index` in their published roles.
- Record Number with the city.

## Quirks

- Placeholder licensed professional `NEED CITY LICENSE OR INFO` until staff fill it; skip it.
- Descriptions carry staff notes (`**Waiting for bldg permit approval 12/4 -JS**`).
