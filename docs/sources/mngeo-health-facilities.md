# MnGeo Health Facilities

Created: 2026-12-07 · Last updated: 2026-12-07

Two Minnesota Geospatial Commons layers that MnGeo builds from the Minnesota Department of Health (MDH) Directory of
Licensed and Certified Health Care Providers: Minnesota Hospitals and Minnesota Licensed Nursing and Boarding Care
Homes. Registry entry: `mngeo-health-facilities`.

Result: `cost_model: free`, `automation_allowed: unclear`, `status: verified`, priority 3.

## Endpoints

ArcGIS REST FeatureServers on `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mngeo/`, layer 0
each, `maxRecordCount` 2000:

| Layer | Service | Rows (2026-12-07) |
| ----- | ------- | ----------------- |
| Health Facility Hospitals | `health_facility_hospitals/FeatureServer/0` | 142 |
| Health Facility Nursing Boarding | `health_facility_nursing_boarding/FeatureServer/0` | 359 |

Query: `/query?where=1%3D1&outFields=*&returnGeometry=false&orderByFields=OBJECTID&f=json`, with
`resultRecordCount` and `resultOffset` for paging (one page holds a whole layer). `returnCountOnly=true` gives the
count. Each layer also has a zip, a GeoPackage and a metadata PDF at
`https://operations.gis.data.mn.gov/api/publicdownload/download/<494|495>/` (`health_facility_hospitals.zip`,
`.gpkg`, `metadata.pdf`). The Geospatial Commons search API
(`https://gis.data.mn.gov/api/search/v1/collections/all/items?q=...`) lists both.

Samples: `samples/mngeo-health-facilities/hospitals-query.json` and `nursing-boarding-query.json` (three rows each,
attributes only). Fixture: `fixtures/mngeo-health-facilities.json` (`hospitals`, `nursingBoarding`).

## Fields

| Field | Type | Notes |
| ----- | ---- | ----- |
| `objectid` | OID | Changes when MnGeo rebuilds the layer |
| `hfid` | integer | MDH directory id; one facility repeats with each provider type (Abbott Northwestern: `HOSPITAL` and `ORGAN PROCUREMENT`) |
| `name` | string | Cut at 30 characters |
| `address`, `city`, `state`, `zip` | string, `zip` integer | Physical address |
| `telephone` | integer | Ten digits, no punctuation |
| `adminstrator` | string | Sic; the facility's main administrator, a person |
| `license_type` | string | The owner's legal form (`NONPROFIT CORPORATION`, `CORPORATION`) |
| `provider_type` | string | Cut at 40 characters (`SKILLED NURSING FACILITY/NURSING FACILIT`) |

There is no license number, status, issue or expiry date, or bed count. Record id: `hfid` plus `provider_type`.

## Terms

Hospitals metadata (`download/494/metadata.pdf`, last updated 2026-04-23): "Access Constraints: None"; "Use
Constraints: The use of this data is conditioned on acceptance of the MDH terms and conditions in the Distribution
Liability section." That section is a warranty disclaimer: "Data is provided "as-is". The Minnesota Department of
Health makes no warranty, expressed or implied, and disclaims all implied warranties of the data for any purpose. ...
MDH shall not be liable for any activity involving the data". "Maintenance and Update Frequency: Annually".

The nursing layer's license text instead says: "The use of this data is conditioned on acceptance of the DHS terms
and conditions outlined at https://licensinglookup.dhs.state.mn.us/Disclaimer.aspx" (not read). No fee, no bot
clause, no reuse limit found, so `cost_model: free` and `automation_allowed: unclear` until the DHS disclaimer is
read.

## Ingestion

`src/ingest/mngeo-health-facilities.ts`, monthly: one query per layer (a layer that outgrows one 2000-row page, or
comes back empty, fails the run), every facility upserted into business_licenses (`health_facility`) as
docs/schema/normalized.md maps it, its administrator to license_contacts and people_index, and facilities missing from
both layers marked removed. A run out of budget keeps its start in the cursor; the next run writes every facility
again and then marks the rest removed. The nursing layer lists some facilities twice under the same `hfid` and
provider type, identical but for `objectid` (hfid 733 at objectids 299 and 300 on 2026-12-07); the copy is dropped.
A second listing whose details differ, or a row with no whole-number `hfid` or no provider type, is skipped and
counted in `rows_skipped` (7 on 2026-12-07: Boarding and Lodging registrations at objectids 341 and 354 to 359 with
no `hfid`, six of them with no name either). A row skipped for a blank provider type keeps every stored facility
with its `hfid` marked seen, so none is marked removed. More than half of a layer unreadable fails the run before
anything is marked removed.

## Quirks

- Only hospitals and nursing homes. The MDH directory itself (every facility type, updated daily, with a CSV
  download per its lineage note) is at `https://www.health.state.mn.us/facilities/regulation/directory/providersearch.html`,
  but `www.health.state.mn.us` answered `pnpm capture` and WebFetch with 403 on 2026-12-07.
- `gisdata.mn.gov/dataset/health-facility-providers` (the old CKAN page) now redirects to the ArcGIS Hub at
  `gis.data.mn.gov`.
- Stored, not live: administrator names go to people_index, and facilities join to contract_awards and payments by
  name.
