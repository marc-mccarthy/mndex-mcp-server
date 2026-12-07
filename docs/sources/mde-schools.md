# MDE School Locations and Boundaries

Created: 2026-12-07 · Last updated: 2026-12-07

The Minnesota Department of Education (MDE) publishes its school program locations, school buildings, district
boundaries and attendance areas on the Minnesota Geospatial Commons as ArcGIS FeatureServers with no key. Registry
entry: `mde-schools`.

Result: `cost_model: free`, `automation_allowed: yes`, `status: verified`, priority 2, live.

The Report Card (test scores, enrollment, graduation) is a separate source, `mde-report-card`, which sits behind a
captcha (needs-human).

## Endpoints

Base `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mde`, each layer `/FeatureServer/0`,
`maxRecordCount` 2000, standard ArcGIS `/query` (`where`, `outFields`, `geometry` with `esriGeometryPoint` and
`spatialRel=esriSpatialRelIntersects` for point-in-polygon, `returnGeometry=false`, `resultOffset`,
`resultRecordCount`, `returnCountOnly`, `outSR=4326`).

| Layer | Rows (2026-12-07) | Notes |
| ----- | ----------------- | ----- |
| `struc_school_program_locs` | 5,904 | Every public and nonpublic program location, SY2025-26, points |
| `struc_school_buildings` | 1,184 | Public school buildings, points |
| `bdry_school_district_boundaries` | 329 | District polygons, SY2025-26 (EPSG 26915) |
| `bdry_school_attendance_areas` | 776 | Elementary, middle and high attendance areas per district, polygons |
| `struc_pubschool_2000s`, `struc_nonpubschool_2000s`, `struc_schooldistrictctr_2000s`, `bdry_school_district_1990s` | not counted | Historical layers (2002–2009, 1989–2000) |

Commons search (ArcGIS Hub): `https://gis.data.mn.gov/api/search/v1/collections/dataset/items?q=<text>&limit=<n>`,
which gives each layer's item id, `url` and `licenseInfo`. School Program Locations is item
`ce1a06d6b8384408bdc7687b6f0f86e9`.

Samples: `program-locs-layer.json` (layer definition), `program-locs-count.json`, `program-locs-sample.json` (three
Hennepin rows), `district-boundaries-sample.json`, `attendance-areas-sample.json`, `commons-search.json`,
`commons-program-locs-item.json`. Fixture: `fixtures/mde-schools.json` (`program_locations`, `district_boundaries`,
`attendance_areas`).

## Fields

Program location: `orgid` (MDE organization id, number), `orgtype` (district type: `01` independent, `03` special,
`07` charter, `31` nonpublic, and others), `orgnumber`, `schnumber`, `formid` (`<orgnumber>-<orgtype>-<schnumber>`),
`gisname`, `mdename`, `altname`, `gisaddr`, `mdeaddr`, `pubpriv` (`Public`, `Private or Nonpublic`), `loctype`,
`graderange` (`KG-8`), `class` (MDE school classification code), `magnet`, `locdistid`, `locdistname` (district the
site lies in), `countycode` (FIPS, `27053`), `countyname`, `createdt`, `updatedt` (epoch ms), `fed_schnum` (NCES
school id), `web_url` (`NA` when none), `year` (`SY2025-26`).

District: `sdorgid`, `formid`, `sdtype`, `sdnumber`, `prefname`, `shortname`, `web_url`, `sqmiles`, `acres`.

Attendance area: `sdorgid`, `sdtype`, `sdnumber`, `sdprefname`, then per level (`elem_`, `midd_`, `high_`) the
school's `orgid`, `name` and `multi` (`Y` when more than one school serves the area).

## Terms

- School Program Locations, `licenseInfo`: "In obtaining this data from MDE and MnGeo, it is understood that you
  and/or your organization have the right to use it for any purpose. If you modify it, you are encouraged to apply
  responsible best practices by documenting those changes in a metadata record. If you transmit or provide the data
  to another user, it is your responsibility to provide appropriate content, limitation, warranty and liability
  information as you see fit."
- No key, fee or rate limit. `enterprise.gisdata.mn.gov/robots.txt` returns 404 (none).

## Join keys

`orgid` and `formid` join program locations to attendance areas (`elem_orgid`, `midd_orgid`, `high_orgid`) and to
MDE Report Card data by district and school number; `fed_schnum` is the NCES school id, which joins to federal
Common Core of Data enrollment; `countycode`; a point (lat/long) answers "which district and schools serve this
address" through a point-in-polygon query on the boundary layers.

## Notes

- Live (DATA DESIGN 1): real ArcGIS `/query` with filters and paging, and no join, person search or alert depends
  on it. A schools tool caches answers for a day; the layers change once a school year.
- Keep geometry out of D1 (DATA DESIGN 6): query with `returnGeometry=false`, or `outSR=4326` points only.
