# Hennepin County Septic Permits

Created: 2026-12-06 · Last updated: 2026-12-06

Septic (SSTS) sites and permits that Hennepin County Environmental Health issues in the cities that leave
septic regulation to the county, mostly the rural northwest and west (Corcoran, Minnetrista, Greenfield,
Rogers, Brooklyn Park, Plymouth, Maple Grove). Served by the county's Natural Resources Interactive Map,
<https://gis.hennepin.us/naturalresources>, which the county's septic page links as "Septic system records
by property". Registry entry: `hennepin-septic`.

Hennepin County issues no building permits: every part of the county is inside a city, and the cities issue
them. The county also inspects food, pools and lodging in some suburbs, but publishes no inspection results
(searched 2026-12-06), so this is the only county-level permit data found.

## Terms

- App disclaimer: "This data (i) is furnished 'AS IS' with no representation as to completeness or
  accuracy; (ii) is furnished with no warranty of any kind; and (iii) is not suitable for legal, engineering
  or surveying purposes. Hennepin County shall not be liable for any damage, injury or loss resulting from
  this data." Footer: "© Hennepin County — All Rights Reserved". No reuse grant and no bot clause.
- `https://gis.hennepin.us/robots.txt`: `User-Agent: *` / `Disallow: /`.
- The service's `copyrightText` is empty.

Result: `automation_allowed: unclear` (robots.txt disallows all, no reuse grant), `cost_model: free`.

## Endpoints

Base: `https://gis.hennepin.us/arcgis/rest/services/Maps/NATURALRESOURCES/MapServer` (ArcGIS Server, no
auth, capabilities `Map,Query,Data`, `maxRecordCount` 2000). Of its 50-odd layers, four are septic data:

| Layer | Name                      | Rows (2026-12-06) | Use                                   |
| ----- | ------------------------- | ----------------- | ------------------------------------- |
| 31    | Septic Sites              | 5,972             | One site per property with PID        |
| 33    | Septic Permits            | 2,412             | Permits, keyed to a site              |
| 34    | Septic Permit Attachments | not counted (ids to 86,185) | Permit documents (PDF names)          |
| 32    | Septic Site Attachments   | not counted       | Site documents                        |
| 30    | Parcels with Septic Systems | not counted     | Map symbology over parcels            |

`GET {base}/{layer}/query` with `where`, `outFields=*`, `returnGeometry=false`, `orderByFields`,
`resultOffset` and `resultRecordCount` (≤ 2000), `returnCountOnly`, `outStatistics` with
`groupByFieldsForStatistics`, `f=json`. `exceededTransferLimit: true` marks more pages.

The app builds attachment links as `https://gis.hennepin.us/septic_attachments/<DOC_NAME>`; the one tried
returned 404, so documents are not reachable. Ingestion needs only layers 31 and 33.

## Size and freshness

- 5,972 sites and 2,412 permits; newest permit 26COR083 (Corcoran, 2026). Permit numbers are
  `<yy><city code><seq>`, for example `26GRF082` is Greenfield's 82nd of 2026.
- No date fields on permits or sites; the year comes from the permit number, and attachments carry
  `LAST_MODIFIED`. Update frequency unknown; the app reads the live layer.
- Tiny: under 1 MB in D1.

## Incremental fetch

No modified date. A weekly full pass (3 pages of sites, 2 of permits) with `content_hash` upserts and
`removed_at` is cheap. `PERMIT_ID` rises with each new permit, so `PERMIT_ID > <last>` finds new ones.

## Fields

Layer 33, Septic Permits:

| Field           | Type   | Notes                                                                 |
| --------------- | ------ | --------------------------------------------------------------------- |
| `PERMIT_ID`     | OID    | Stable record id                                                      |
| `PERMIT_NO`     | string(20) | `26COR083`: year, city code, sequence                             |
| `SITE_ID`       | int    | Joins layer 31                                                        |
| `PERMIT_TYPE`   | int    | Undocumented code (667 most common, 915 permits; 270 null)            |
| `ATTACHMENT_CT` | int    | Number of documents                                                   |

Layer 31, Septic Sites: `SITE_ID` (OID), `SYSTEM_ID` (int, mostly null), `PID` (string, 13-digit Hennepin
PID), `ADDRESS`, `CITY` (free text with typos such as `CORCORN`, `MTK`), `ZIP`, `STATUS` (`Active`,
`Inactive`, `Unknown`), `PERMIT_CT`, `ATTACHMENT_CT`.

Layer 34, Septic Permit Attachments: `ATTACH_ID`, `DOC_NAME`, `ATTACH_NAME`, `PERMIT_NO` (holds the
permit's `PERMIT_ID` as a string, not its `PERMIT_NO`), `LAST_MODIFIED` (epoch ms).

## Join keys

- Parcel: `state_pin = '27053-' || PID`, the same scheme as `minneapolis-permits`.
- No contractor, owner or license number; the installer's name is only in the PDF documents.

## Quirks

- `PERMIT_TYPE` codes are not in the service or the app bundle; store the code as published.
- Attachment layer `PERMIT_NO` is the permit's `PERMIT_ID`.
- The city names are typed by hand; normalize against the PID's city when joining.
