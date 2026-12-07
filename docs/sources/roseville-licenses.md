# Roseville Licenses (Accela Citizen Access)

Created: 2026-12-07 · Last updated: 2026-12-07

The Licenses module of the City of Roseville's Accela Citizen Access site
(<https://aca-prod.accela.com/ROSEVILLE_MN/Cap/CapHome.aspx?module=Licenses&TabName=Licenses>), the same site and
search mechanics as [roseville-permits](roseville-permits.md). The search is public. Its record types are City
Contractor License (and its application), Rental License, Rental Registration and Short-Term Rental License (each
with application and renewal records) and Historic Licenses (records converted from the old system). The type
list has no liquor or other business license types (what Historic Licenses holds was not checked). Registry entry: `roseville-licenses`.

## Terms

Same site and terms as `roseville-permits`: `aca-prod.accela.com/robots.txt` is 404; the city's
[copyright notice](https://www.cityofroseville.com/site/copyright) says "All content © 2006-2026 Roseville and its
representatives. All rights reserved." with no reuse or bot clause; Accela pages show no terms. Result:
`automation_allowed: unclear`, `cost_model: free`. Better route: a license export, or a written OK to republish,
from the city; row in `docs/access-options.md`.

## Endpoints

| Endpoint | Use |
| -------- | --- |
| `GET/POST https://aca-prod.accela.com/ROSEVILLE_MN/Cap/CapHome.aspx?module=Licenses&TabName=Licenses` | Search form and WebForms postbacks (search, next page) |
| `GET https://aca-prod.accela.com/ROSEVILLE_MN/Cap/CapDetail.aspx?Module=Licenses&TabName=Licenses&capID1=…&capID2=…&capID3=…&agencyCode=ROSEVILLE_MN` | One license record |

Checked in a browser session (Playwright) on 2026-12-07: the default search (the last two years) answers
"Showing 1-20 of 200+" (`samples/roseville-licenses/results-page1.html`). The grid caps at 200+ rows, so a full read
goes one short date window at a time.

## Fields

Result grid: the same span ids as the permit grid: record number, record type (`City Contractor License`, `Rental
Registration Application`), `lblProjectName` (the contractor's business name, `Garlock- French Roofing`; empty for
rentals), address (rentals), expiration date (contractor licenses run one year, `12/04/2027`), status (`Active`,
`Issued`, `In Review`) and short notes. Unlike the permit grid, it has no Date column, so a record's opened date is
unknown (the search still filters by it).

## Size and freshness (2026-12-07)

- Not measured: the grid caps at 200+. The newest page holds records from 2026-12-04, several a day in December, when
  contractor licenses renew.

## Ingestion plan

Built: `src/ingest/roseville-licenses.ts`, a site file over the `maplewood-licenses` reader
(`src/ingest/accela-licenses.ts`), daily: one week of opened dates at a time from 2010-01-01, grid only (no detail
page), only new or changed rows written. Application, License and Renewal records are each stored, since the grid
does not link them. Mapped to business_licenses as in `docs/schema/normalized.md`: City Contractor License as
`trade_card` with the contractor name (`lblProjectName`) in `name`, no `applied_on`, rental types as `rental` with the address to
`address_norm`, then `state_pin` by address when one live parcel matches.

## Join keys

- Contractor: the business name (`name_norm`) to `dli-licenses` and to `roseville-permits` contractors (Roseville
  permits name a DLI license number; the city license does not), possible matches.
- Parcel: rental addresses by `address_norm` (street only, city Roseville).
