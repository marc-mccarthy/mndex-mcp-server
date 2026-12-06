# Saint Paul Approved Building Permits (Open Information, ArcGIS, frozen 2025-06-30)

Created: 2026-12-06 · Last updated: 2026-12-06

The City of Saint Paul's Department of Safety and Inspections permits from its old AMANDA system, published on
the city's open information portal (`information.stpaul.gov`). It covers issue dates 2015-06-30 to 2025-06-30
and stopped when the city moved to PAULIE ([saint-paul-permits](saint-paul-permits.md)); the layer's last data
edit is 2025-07-01. Hub items: `85d285812604427c9270ea44842081d0` (Approved Building Permits, all permit types),
`cb618c6b5f8f46b696674e74a3fb5b2d` (Building Permits only) and `94a3388f8aa44cf2a8cca2bedcb358ae` (Demolition
only), all views of one layer. Registry entry: `saint-paul-permits-open-data`.

## Why ingest it

Unlike the PAULIE search, every row carries the contractor's name and address. One paged pass loads ten years of
contractor history for `contractor_profile` with 160 requests instead of about 950,000 PAULIE detail and
contacts calls.

## Terms

- ArcGIS item `licenseInfo`: "Public Domain. This data are provided to you "as is" and without any warranty as
  to their performance, merchantability, or fitness for any particular purpose. The City of Saint Paul does not
  represent or warrant that the data or the data documentation are error-free, complete, current, or accurate."
- `services1.arcgis.com` has no robots.txt.

Result: `automation_allowed: yes`, `cost_model: free`.

## Endpoints

Base: `https://services1.arcgis.com/9meaaHE3uiba0zr8/arcgis/rest/services` (ArcGIS Online, no auth,
`maxRecordCount` 2000).

| Endpoint                                                   | Use                                  |
| ---------------------------------------------------------- | ------------------------------------ |
| `GET {base}/Approved_Building_Permits/FeatureServer/0/query` | All 317,968 permits (used for ingestion) |
| `GET {base}/Building_Permits_/FeatureServer/0/query`       | View: `Building Permit` type only    |
| `GET {base}/Permit_Tppe_Demolition_Permit/FeatureServer/0/query` | View: demolition only          |

Query params as for ArcGIS: `where=OBJECTID > <last seen>` (keyset paging; `resultOffset` also works),
`outFields`, `orderByFields=OBJECTID`, `resultRecordCount` ≤ 2000, `returnGeometry=false`, `f=json`.
`PERMITNUMBER` is unique (317,968 distinct values, checked 2026-12-06).

## Size (2026-12-06)

317,968 permits by `FOLDER_TYPE`: Building 86,593; Electrical 73,954; Mechanical 57,855; Plumbing/Gasfitting
40,922; Warm Air and Ventilation 34,946; Fence 7,796; Fire Engineering 7,482; Elevating Device 3,623; Billboard
/ Sign 2,478; Stucco/Plaster 1,225; Demolition 1,086; Moving 8. About 190 MB in D1 at roughly 600 bytes per row.

## Incremental fetch

None needed: load once, then check `editingInfo.dataLastEditDate` on the layer quarterly and reload only if it
changes.

## Fields

| Field               | Type           | Notes                                                       |
| ------------------- | -------------- | ----------------------------------------------------------- |
| `PERMITNUMBER`      | string         | `YY-NNNNNN`; the record ID, same numbers as migrated PAULIE permits |
| `FOLDER_TYPE`       | string         | Permit type (see counts)                                    |
| `SUB_TYPE`, `WORK_TYPE` | string     | e.g. `Single Family Dwelling`, `Express Repair`             |
| `STATUS`            | string         | `Finaled` 250,097; `Active/Issued` 45,209; `Inspected` 21,873; `Issued` 687; `Finaled - No Inspection` 84; `In Process` 18 |
| `ISSUEDATE`, `EXPIRATIONDATE`, `FINALDATE` | date (epoch ms) | Central wall-clock times stored as UTC (expiry dates sit at 00:00Z), so ingestion reads the UTC date |
| `FOLDERDESCRIPTION` | string         | Scope of work                                               |
| `EST_VALUE_OF_WORK`, `STATE_VALUATION` | double | Job value; either may be null                        |
| `ADDRESS`           | string         | Site address without city                                   |
| `PIN`               | string         | Ramsey County PIN, 12 digits                                |
| `PROPERTYRSN`       | int            | AMANDA property ID                                          |
| `LATITUE`, `LONGITUTE` | string      | Site point (WGS84), misspelled names, text                  |
| `PROPX`, `PROPY`    | double         | Site point in state plane                                   |
| `WARD`, `DISTRINCT` | string, int    | Ward and planning district (misspelled)                     |
| `CONTRACTORNAME`    | string         | Contact person and company run together, e.g. `MAURICE WEAVER WEAVER ELECTRICAL INC` |
| `CONTRACTORADDRESS` | string         | One line                                                    |

## Join keys

- Parcel: `state_pin = '27123-' || PIN` (same PIN scheme as PAULIE, checked against `metrogis-parcels`).
- Contractor: `CONTRACTORNAME` holds a person's name before the company name with no separator; match to
  `dli-licenses` by the company name found at the end (possible matches only).
- People: `CONTRACTORNAME` goes to `people_index` as permit contractor.
