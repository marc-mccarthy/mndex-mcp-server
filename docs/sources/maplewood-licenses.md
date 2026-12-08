# Maplewood Licenses (Accela Citizen Access)

Created: 2026-12-07 · Last updated: 2026-12-07

The Licenses module of the City of Maplewood's Accela Citizen Access site
(<https://aca-prod.accela.com/MAPLEWOOD/Cap/CapHome.aspx?module=Licenses&TabName=Licenses>), the same site and
search mechanics as [maplewood-permits](maplewood-permits.md). The search is public. Its record types cover
liquor (on sale, off sale, club, wine, 3.2 beer), food establishments and mobile food units, tobacco, cannabis and
lower-potency hemp retail, lodging, massage centers and therapists, motor fuel stations, motor vehicle repair, used
car dealers, pawnbrokers and secondhand dealers, solid waste collection, rental property, building and public works
contractors, home occupations and temporary event permits (the full list is the `ddlGSPermitType` options in
`samples/maplewood-licenses/caphome.html`). Registry entry: `maplewood-licenses`.

## Terms

Same site and terms as `maplewood-permits`: `aca-prod.accela.com/robots.txt` is 404; the city's
[copyright notice](https://maplewoodmn.gov/site/copyright) says "content © 2006-2026 City of Maplewood and its
representatives. All rights reserved." with no reuse or bot clause; Accela pages show no terms. Result:
`automation_allowed: unclear`, `cost_model: free`. Better route: a license export, or a written OK to republish,
from the city clerk; row in `docs/access-options.md`.

## Endpoints

| Endpoint | Use |
| -------- | --- |
| `GET/POST https://aca-prod.accela.com/MAPLEWOOD/Cap/CapHome.aspx?module=Licenses&TabName=Licenses` | Search form and WebForms postbacks (search, next page) |
| `GET https://aca-prod.accela.com/MAPLEWOOD/Cap/CapDetail.aspx?Module=Licenses&TabName=Licenses&capID1=…&capID2=…&capID3=…&agencyCode=MAPLEWOOD` | One license record |

The general search takes a license number, license type, DBA / trade name, a start and end date (default the last
ten years), and an address. Checked in a browser session (Playwright) on 2026-12-07: the default search answers
"Showing 1-20 of 200+", newest first (`samples/maplewood-licenses/results-page1.html`). As with permits the grid
shows at most 200+ rows, so a full read goes one short date window at a time.

## Fields

Result grid (same span ids as the permit grid, `ctl00_PlaceHolderMain_dgvPermitList_gdvPermitList_ctlNN_*`):
`lblUpdatedTime` (date), `hlPermitNumber` (detail link with `capID1`-`capID3`), `lblPermitNumber1` (record number,
`RENTR-26-00492`), `lblType` (record type, `Rental Property Renewal`), `lblProjectName` (DBA name, or a rental's
street address, or a massage therapist's own name), `lblAddress`, `lblExpirationDate`, `lblStatus` (`Submitted`,
`Issued`, `Active` and others), `lblShortNote`. Application, License and Renewal are separate records of one type.

Detail page (`samples/maplewood-licenses/detail-rental.html`): record number, record status, licensed professional
and an owner section (empty on the rental sampled).

## Size and freshness (2026-12-07)

- Not measured: the grid caps at 200+. The newest 20 rows were applied for on 2026-12-05 and 2026-12-06, so tens of
  records a week, more at renewal season.

## Ingestion

Stored, daily, in `src/ingest/maplewood-licenses.ts` over `src/ingest/accela-licenses.ts`, which uses the
`maplewood-permits` Accela search (`src/ingest/accela-permits.ts`) on `module=Licenses`: one week of dates at a time,
grid rows only (the grid has every stored field, so no detail page is fetched), and only new or changed rows are
written. The first load starts at 2010-01-01 (unchecked; the search form defaults to the last ten years); daily runs
search the last 30 days and every 30 days the last year. Application, License and Renewal records are each stored
as their own row: the grid gives no link between an application's number and its license's number. `Plan Review`
records and the `Animal` types (dogs and poultry are a household's, not a business's) are skipped. Map to
business_licenses as in `docs/schema/normalized.md`: category from the type (liquor, food, tobacco, rental,
`trade_card` for contractor licenses, else other), `lblShortNote` as the subtype, `lblProjectName` as the DBA (a
`<company> dba: <trade name>` value is split into name and DBA; a rental's street is not a name), address to
`address_norm` (the grid shortens a leading direction to `No`, `So`, `Ea`, `We`), then `state_pin` at write time when
exactly one live parcel has that `address_norm`; a license written before its parcel keeps a null `state_pin` until
its row changes. Massage therapist records name a person: the licensee, and the holder in license_contacts
(`holder`).

## Join keys

- Parcel: `address_norm` (no PIN in the grid).
- Business: DBA (`name_norm`) to `age-liquor-licenses`, other business licenses and contract awards.
- Contractor: building and public works contractor names to `dli-licenses` and permit contractors (possible
  matches).
