# DNR Recreation Layers on the Geospatial Commons

Created: 2026-12-07 · Last updated: 2026-12-07

The Minnesota DNR publishes its recreation layers on the Minnesota Geospatial Commons as ArcGIS FeatureServers:
public water access sites, state parks and recreation areas, state trails, state forest campgrounds and wildlife
management area facilities. Registry entry: `dnr-commons`.

Result: `cost_model: non-commercial-only`, `automation_allowed: unclear`, `status: needs-human`, priority 2. Same
reason as [dnr-lakefinder](dnr-lakefinder.md): commercial use needs a signed DNR Data License Agreement.

## Endpoints

All under `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_dnr/<layer>/FeatureServer/0/query`
(`where`, `outFields`, `returnGeometry=false`, `resultOffset`, `resultRecordCount`, `returnCountOnly`, `f=json`).

| Layer | Rows (2026-12-07) | Notes |
| ----- | ----------------- | ----- |
| `struc_water_access_sites` | 3,025 | Public water accesses: `unique_swas_id`, `access_name`, `administrator`, `county_name`, `directions`, `launch_type`, `ramp_surface`, `number_of_ramps`, `number_of_docks`, parking counts, `number_of_toilets`, `dow_lake_id`, `lake_name`, `water_body_acres`, river and water trail fields |
| `bdry_dnr_lrs_prk` | 83 | State parks, recreation areas and waysides (boundaries) |
| `trans_state_trails_minnesota`, `trans_state_park_trails_roads` | not counted | Trail name, unit, allowed uses as 0/1 flags, surface, width, length in miles |
| `struc_state_forest_campgrounds` | not counted | State forest campgrounds and day-use areas |
| `struc_dnr_wld_mgmt_areas_pub`, `bdry_dnr_leg_hunting_prk_pub` | not counted | WMA public facilities; park lands open to hunting |

Each layer also has a download and `metadata.pdf` under `https://operations.gis.data.mn.gov/api/publicdownload/
download/<n>/` (state trails: `835`). Sample: `samples/dnr-commons/water-access-sites-query.json` (three rows).

## Terms

- State Trails metadata (`download/835/metadata.pdf`): "Access Constraints: None"; "Use Constraints: Use of the data
  are constrained only by the DNR GIS Data License Agreement. See the Distribution Liability section below for a
  link."; "Distribution Liability: The Minnesota Department of Natural Resources General Geographic Data License
  Agreement is online: http://www.dnr.state.mn.us/sitetools/data_software_license.html". That page has a title and
  no body text (read 2026-12-07). Of the other layers, only the start of each Hub `licenseInfo` was read: it names
  the same agreement (forest campgrounds, culvert inventory, WMA facilities) or opens with an accuracy or navigation
  disclaimer (water accesses, parks).
- [Data Requests for Commercial Use](https://www.dnr.state.mn.us/aboutdnr/data-requests-commercial-use.html) and its
  [form](https://files.dnr.state.mn.us/eco/lakemapping/agreement.pdf): the Dataset is "the MNDNR published Dataset
  obtained from the Minnesota Geospatial Commons or other MNDNR Datasets"; commercial users "will need to complete
  and submit this form". Quoted in full in [dnr-lakefinder](dnr-lakefinder.md).
