# City of Minneapolis Licenses (Open Data)

Created: 2026-12-07 · Last updated: 2026-12-07

Minneapolis publishes three current license layers on its open data portal (opendata.minneapolismn.gov, ArcGIS
Hub, org `cityoflakes`, service org `afSMGVsC7QlRK1kZ`): on-sale liquor, off-sale liquor and active rental licenses.
The city has no general business-license layer. Registry entry: `minneapolis-licenses`.

Result: `cost_model: free`, `automation_allowed: yes`, `status: verified`, priority 2, stored.

## Endpoints

All are ArcGIS REST FeatureServer layers, `maxRecordCount` 2000, queried with
`where=1=1&outFields=*&returnGeometry=false&orderByFields=OBJECTID&resultOffset=<n>&resultRecordCount=2000&f=json`.

| Layer | Rows (2026-12-07) | Refresh |
| ----- | ----------------- | ------- |
| `https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services/On_Sale_Liquor/FeatureServer/0/query` | 641 | Monthly, last Friday of the month, 7:30 PM |
| `https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services/Off_Sale_Liquor/FeatureServer/0/query` | 182 (78 Approved, 87 Inactive, 17 Pending) | Same as on-sale |
| `https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services/Active_Rental_Licenses/FeatureServer/0/query` | 23,320 (23,313 Active, 5 In Process, 2 Hold); latest `issueDate` 2026-12-04 | Weekly, Fridays 2:45 AM |

Not ingested: the trade license layers `Plumber_Gas_Specific` (415), `Mechanical_Heating` (906: Gas Fitter,
Steam/Hot Water, Refrigeration, Warm Air/Ventilation) and `Residential_Specialty` (116). Their snippets say "Active
... trade license holders", but every Plumber and Mechanical row expires 2023-12-01 and Residential Specialty rows
expire by 2024-12-01, so they are stale snapshots. DLI already covers these trades statewide (`dli-licenses`).

Samples: `samples/minneapolis-licenses/on-sale-liquor-query.json`, `off-sale-liquor-query.json`,
`active-rental-licenses-query.json` (three rows each; the rental sample omits phone and email). Fixture:
`fixtures/minneapolis-licenses.json` (`on_sale_liquor`, `off_sale_liquor`, `active_rental_licenses`).

## Fields

Liquor layers (on-sale and off-sale share the schema):

| Field | Type | Notes |
| ----- | ---- | ----- |
| `licenseNumber` | string | `LIC` + digits; the record id. `OBJECTID` is not stable |
| `apn` | string(13) | Hennepin PID; `state_pin = '27053-' \|\| apn` |
| `licenseType` | string | `BLLiquor`, `BLWine`, `BLBrewery`, `BLLiqOff` ... |
| `licenseStatus` | string | `Approved`, `Pending`, `Inactive` |
| `liquorType` | string | `On Sale` or `Off Sale` |
| `issueDate`, `expirationDate` | date (epoch ms) | `expirationYear` integer too |
| `licenseName` | string | Business (trade) name; no owner or legal entity |
| `address` | string | Premises street address, upper case, no city or zip |
| `endorsements` | string | `; `-separated, leading space |
| `ward`, `neighborhood`, `lat`, `long`, `xWebMercator`, `yWebMercator` | | Location |
| `lastUpdateDate` | date (epoch ms) | Row change date: incremental filter |

Active rental licenses:

| Field | Type | Notes |
| ----- | ---- | ----- |
| `licenseNumber` | string | `LIC` + digits; the record id |
| `rentalID` | string | Rental property id |
| `apn` | string(13) | Hennepin PID (3 of 3 checked matched `metrogis-parcels` with the same street address) |
| `category` | string | `CONV`, `CHOWN` ... |
| `milestone`, `status` | string | `Active`, `In Process`, `Hold` |
| `tier` | string | `Tier 1`–`Tier 3` (inspection tier) |
| `issueDate`, `expirationDate` | string | `YYYY-MM-DD hh:mm:ss`, not epoch |
| `address` | string | Rental property address |
| `ownerName`, `ownerAddress1`, `ownerAddress2`, `ownerCity`, `ownerState`, `ownerZip` | string | Owner, a person or a company, mixed case |
| `applicantName`, `applicantAddress1` ... `applicantZip` | string | Applicant (often the owner or a manager) |
| `ownerPhone`, `ownerEmail`, `applicantPhone`, `applicantEmail` | string | Published, but not stored (see Ingestion notes) |
| `licensedUnits` | string | Number of units |
| `ward`, `neighborhoodDesc`, `communityDesc`, `policePrecinct` | string | |
| `shortTermRental` | string | `Yes`/`No` |
| `latitude`, `longitude` | double | |

The rental layer has no row change date; the layer holds only current licenses, so a dropped row is an expired or
revoked license.

## Terms

Every item's license is CC0-1.0: "To the extent possible under law, City of Minneapolis has waived all copyright and
related or neighboring rights to Open Data." The disclaimer: "The City of Minneapolis does not warrant or guarantee
that the Geographic Information Systems (GIS) data or maps are complete, current, or accurate." No bot or scraping
clause; `services.arcgis.com` has no robots.txt. No fee.

## Ingestion notes

- Stored: owner and applicant names go to people_index (rental owner role), license names join to businesses and
  state liquor licenses (`age-liquor-licenses`) by `name_norm` and address, and alerts report new and dropped
  licenses.
- Built in `src/ingest/minneapolis-licenses.ts`. Each day it reads every layer's `editingInfo.dataLastEditDate`; when
  any changed (rental weekly, liquor monthly) or is missing, one full pass reads all three layers in pages of 2000 by
  `OBJECTID`, resuming across ticks, upserts by `liquor:` or `rental:` plus `licenseNumber` with `content_hash`, and
  then sets `removed_at` on licenses the pass did not see. A layer republished during the pass restarts it, since
  `OBJECTID` is not stable. A full pass is about 350 D1 batches. About 23,000 rows at roughly 500 bytes, about 12 MB.
- Liquor dates are epoch ms: older rows are stamped at UTC midnight (that UTC date is kept), newer ones at a Central
  time (the Central date is used).
- Saint Paul has no current license layer: its open data `Liquor_Licenses` view (306 rows, public domain) stopped at
  2025-07-01, when PAULIE replaced AMANDA. Saint Paul licenses are a separate source (PAULIE license search).
