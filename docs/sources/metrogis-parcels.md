# MetroGIS Regional Parcel Dataset

Created: 2026-12-06 · Last updated: 2026-12-07

Tax parcels of the 7 metro counties (Anoka, Carver, Dakota, Hennepin, Ramsey, Scott, Washington), compiled
quarterly by the Metropolitan Council for MetroGIS. Same GAC parcel standard as
[open-parcels](open-parcels.md), with uppercase field names. Landing page:
<https://metrogis.org/how-do-i-get/parcel-data>; Hub items `136b28bd0d874076b702ca55b9aafffc` (polygons) and
`9c1267487c5e48c287262c21665d0389` (points, aggregate). Registry entry: `metrogis-parcels`.

## Terms

- ArcGIS item `licenseInfo`: "None. This dataset is public domain under the Minnesota Government Data Practices
  Act (Minnesota Statutes Chapter 13)."
- MetroGIS page, Open Data Policy: "the County Boards of Commissioners of each of the Seven Metropolitan Counties
  ... have adopted formal policy resolutions to make their public geospatial data freely available without fee
  or licensure."
- robots.txt: `arcgis.metc.state.mn.us/robots.txt` is 404 (no rules).

Result: `automation_allowed: yes`.

## Why both parcel sources

For the metro counties this source is fresher than open-parcels (Hennepin exported 2026-10-19 here, latest
sale 2026-09-01; open-parcels' latest Hennepin sale is 2026-06-01), keeps sale dates, and keeps the counties'
original casing. Ingestion takes metro parcels from here and open-parcels only for its other 53 counties, so a
`state_pin` has one source.

## Endpoints

Base: `https://arcgis.metc.state.mn.us/data1/rest/services/parcels` (ArcGIS Server, no auth,
`maxRecordCount` 2000, pagination supported).

| Endpoint                                                  | Use                                              |
| --------------------------------------------------------- | ------------------------------------------------ |
| `GET {base}/Parcel_Points_Aggregate/FeatureServer/0/query` | All 7 counties as points (used for ingestion)    |
| `GET {base}/Parcel_Points/FeatureServer/{0-6}/query`       | One layer per county: 0 Anoka, 1 Carver, 2 Dakota, 3 Hennepin, 4 Ramsey, 5 Scott, 6 Washington |
| `GET {base}/Parcels_Aggregate/FeatureServer/0/query`       | All 7 counties as polygons (geometry, live only) |
| `GET {base}/Parcels/FeatureServer`                         | Polygons per county                              |
| `GET {base}/Parcels_<YYYY>/FeatureServer`, `Parcel_Points_<YYYY>/FeatureServer` | Year-end snapshots 2021–2025 (history) |

Query params and pagination are as for open-parcels: `where=CO_NAME='X' AND OBJECTID > N`,
`orderByFields=OBJECTID`, `resultRecordCount` ≤ 2000, `outFields=*`, `outSR=4326`; `exceededTransferLimit`
marks more pages.

## Size and freshness (2026-12-06)

| County     | Points  | Latest `EXP_DATE` |
| ---------- | ------- | ----------------- |
| Anoka      | 140,343 | 2026-09-30        |
| Carver     | 48,124  | 2026-10-02        |
| Dakota     | 167,435 | 2026-10-01        |
| Hennepin   | 447,162 | 2026-10-19        |
| Ramsey     | 167,816 | 2026-09-25        |
| Scott      | 61,872  | 2026-10-01        |
| Washington | 119,454 | 2026-10-01        |

Total 1,152,206. Published quarterly (January, April, July, October). `EDIT_DATE` is filled for some counties
but is the county's edit date, not a publish date; there is no modified-since query, so refresh in full.

## Ingestion

`src/ingest/metrogis-parcels.ts` runs weekly. It first asks the aggregate layer for a statistics fingerprint
(`groupByFieldsForStatistics=CO_CODE` with count, max `EXP_DATE` and max `OBJECTID`; verified 2026-12-06,
one row per county). An unchanged fingerprint ends the run. A new one starts a full pass: pages of 1,000 by
`OBJECTID`, written in batches of 160 parcels, resumed from the last `OBJECTID` over as many hourly ticks as it
takes; parcels the pass did not see are marked removed. `source_as_of` is the row's `EXP_DATE`. Each sale
date goes to `parcel_sales`, and `OWNER_NAME` and `TAX_NAME` go to people_index with the `state_pin` as
shared key. County OBJECTIDs sit in blocks of one million (Anoka from 1, Carver from 1,000,000, and so on).
A point with no `STATE_PIN`, `COUNTY_PIN` or `CO_CODE` (267 on 2026-12-07: Carver 247, Washington 19, Anoka 1, such
as Anoka's OBJECTID 126343, an address point with every PIN null) is skipped and counted in `rows_skipped`, as is a
non-numeric value field; a skipped parcel that still has its `STATE_PIN` is marked seen for the pass, so it and its
people_index rows are never marked removed. More than half of a page unreadable fails the run before anything is
marked removed.

## Fields

The open-parcels field list in uppercase (`COUNTY_PIN`, `STATE_PIN`, address parts, `OWNER_NAME`, `OWNER_MORE`,
`OWN_ADD_L1`–`L4`, `TAX_NAME`, `TAX_ADD_L1`–`L4`, values, use classes, building, sale, legal, districts), plus:

- `PIN` (string): `<county code>-<county_pin>`, e.g. `123-012822140007`.
- `VIEWID` (int): equals `OBJECTID` in the aggregate.

## Quirks

- Anoka's max `SALE_DATE` is in year 3010 and Ramsey's in 2034; reject dates after the fetch date.
- Names and addresses are uppercase for some counties (Ramsey), mixed for others.
- `SPEC_ASSES`, `FIN_SQ_FT` and `N_STANDARD` may be null instead of 0.
- Address line placement differs by county (Ramsey uses `OWN_ADD_L1` and `OWN_ADD_L3`, leaving `L2` empty).
