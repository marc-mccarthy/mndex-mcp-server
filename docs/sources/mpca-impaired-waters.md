# MPCA impaired waters (303(d) list)

Created: 2026-12-07 · Last updated: 2026-12-07

The Minnesota Pollution Control Agency (MPCA) publishes the state's impaired waters list, approved by the U.S. EPA,
as FeatureServers on the Minnesota Geospatial Commons: every lake, stream, wetland and beach that fails a water
quality standard, which pollutant (mercury in fish, nutrients, E. coli, chloride, PFOS ...) and since which year.
Registry entry: `mpca-impaired-waters`.

Result: `cost_model: free`, `automation_allowed: yes`, `status: verified`, priority 2, live.

## Endpoints

Base `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_pca/env_impaired_water_2024/FeatureServer`,
standard ArcGIS `/query`, `maxRecordCount` 2000, no key.

| Layer | Rows (2026-12-07) | Notes |
| ----- | ----------------- | ----- |
| `13` Impaired Lakes | 1,745 | Polygons; `auid` is the DNR lake id (`01-0001-00`) |
| `7` Impaired Streams | 2,103 | Lines; `auid` is `<huc8>-<reach>` |
| `8` Impaired Beaches | 9 | |
| `11` Impaired Wetlands, `0`/`2` wetland and lake points, `1`/`6`/`12` waters partly within reservations | not counted | Published apart for EPA; MPCA asks maps to show them differently |
| `3`/`9`/`14` Delisted, `4`/`5`/`10`/`15`/`16` Corrected | not counted | Waters taken off or corrected in the 2024 cycle |

The same folder (`us_mn_state_pca?f=json`, saved as `pca-folder.json`) has every cycle since 2010, the 2026 draft
and proposed lists (`env_impaired_water_2026_draft`, `env_impaired_water_2026_proposed`, not yet EPA-approved),
assessed waters (`env_assessed_water_2024`, every water assessed, impaired or not), surface water monitoring
stations (`env_eda_surfacewater_stations`), fish tissue results (`env_fcmp_fish_tissue_results`), wastewater
facilities and discharges, closed landfills and remediation sites. Downloads: `https://operations.gis.data.mn.gov/
api/publicdownload/download/315/env_impaired_water_2024.zip` (also `.gpkg`, `metadata.pdf`). Commons item
`cf4baf3c439247b4b51aaefa62cd9f37` (hub search `gis.data.mn.gov/api/search/v1/collections/all/items?q=...`).

Samples: `service.json`, `pca-folder.json`, `hub-search.json`, `metadata.pdf`, `impaired-lakes-sample.json`,
`impaired-streams-sample.json` (three rows each, no geometry). Fixture: `fixtures/mpca-impaired-waters.json`
(`impaired_lakes`, `impaired_streams`, `count`).

## Fields

Lakes and streams share: `objectid`, `auid` (assessment unit id), `cat` (`4A` TMDL approved, `5` TMDL required, ...),
`cat_desc`, `name`, `reach_desc`, `use_class`, `area_acres` (lakes) or `length_miles` (streams), `affected_u`
(affected uses: `AQC` aquatic consumption, `AQR` aquatic recreation, `AQL` aquatic life ...), `like_meet`,
`non_poll`, `nat_back`, `add_mon`, `approved` (parameters with an approved TMDL), `needs_pln` (still need one),
`imp_param` (all impairments, `; `-separated), `new_impair` (new in 2024), `huc_8`, `huc_8_name`, `huc_4`,
`basin`, `county`, `tribal_intersect_extent`, `indian_reservation`, then one year column and one affected-use
column per pollutant (`hg_f`/`hg_f_du` mercury in fish, `nutrients`/`nutri_du`, `e_coli`, `chloride`, `pfos_f`,
`pcb_f`, `tss`, `do_`, `temp`, ...; the year is when that impairment was first listed). Text fields use the string
`None` for empty; year columns are null.

## Terms

Metadata (`download/315/metadata.pdf`): "Access Constraints: None"; "Use Constraints: None"; "made available
pursuant to the Minnesota Government Data Practices Act (Minnesota Statutes Chapter 13). THE GIS DATA ARE PROVIDED
TO YOU AS IS ... If you transmit or provide the GIS Data (or any portion of it) to another user, the GIS Data must
include a copy of this disclaimer." Purpose: "planning, informational, and cartographic purposes related to surface
water quality". No fee or key.

## Join keys

Lake `auid` equals the DNR lake id (`dow_lake_id` in `dnr-commons` water accesses, `dnr-lakefinder`); `county` name;
`huc_8` watershed; geometry (fetch live) for a point-in-waterbody match.

## Notes

- Live (DATA DESIGN 1): a real ArcGIS `/query`, nothing joins on it in D1, and it changes once per two-year cycle.
  A tool queries by name, county or `auid` with `returnGeometry=false`, caches a day, and shows the disclaimer.
- Update: every two years (2024 approved 2024-04-25; the 2026 list is in draft and proposed). A tool reads the
  approved service and moves to `env_impaired_water_2026` once it appears in the folder.
