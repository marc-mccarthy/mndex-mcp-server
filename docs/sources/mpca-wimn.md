# MPCA What's In My Neighborhood Sites

Created: 2026-12-07 · Last updated: 2026-12-07

The Minnesota Pollution Control Agency's What's In My Neighborhood (WIMN) lists every site where the MPCA "carries
out an activity": air quality permits, construction and industrial stormwater, septic (SSTS) and feedlot
registrations, hazardous waste, storage tanks and leak sites, cleanups and enforcement. MnGeo republishes it on the
Minnesota Geospatial Commons. Registry entry: `mpca-wimn`.

Result: `cost_model: free`, `automation_allowed: yes`, `status: verified`, priority 2, stored.

## Endpoints

| Endpoint | Notes |
| -------- | ----- |
| `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_pca/env_my_neighborhood/FeatureServer/0/query` | ArcGIS REST, `maxRecordCount` 2000; 191,564 rows on 2026-12-07 (`returnCountOnly=true`). Page with `orderByFields=OBJECTID&resultOffset=<n>&resultRecordCount=2000`, `outFields=*&returnGeometry=false&f=json`. |
| `https://operations.gis.data.mn.gov/api/publicdownload/download/326/my_neighborhood_sites.csv` | The same sites as one CSV (also `.gpkg`, `.zip`, `metadata.pdf`). |
| `https://pca-gis02.pca.state.mn.us/arcgis/rest/services/WIMN/sites/MapServer/1` | MPCA's own map service, same fields, 191,572 rows. |
| `http://services.pca.state.mn.us/api/v1/wimn/sites` | MPCA's WIMN API: needs at least one filter (`siteId`, `siteName`, `ownerName`, `searchString`, `cityName`, `countyName`, `zipCode`, `activityTypeCode`, `activeSite`, ...), with `format` (json, csv, xls, ...), `fields`, `limit`, `offset`. Documented at `http://services.pca.state.mn.us/api/doc/v1/wimn/sites`. `http://services.pca.state.mn.us/wimn` answered with a Radware bot challenge, so ingestion uses the Commons copy. |
| `https://webapp.pca.state.mn.us/wimn/site/<site_id>` | The public detail page for one site (`site_url`). |

Sample: `samples/mpca-wimn/sites-query.json` (three rows, attributes only). Fixture: `fixtures/mpca-wimn.json`
(`count`, `sites`).

## Fields

| Field | Type | Notes |
| ----- | ---- | ----- |
| `objectid` | OID | Paging order |
| `site_id` | double | MPCA site id; the record id |
| `name` | string(100) | A business, project or place name |
| `active_flag` | `Y`/`N` | |
| `address_street`, `address_city`, `address_state`, `address_zip` | string | Trailing space on the street; `PO Box`, `Portable` and `See location description` occur |
| `city`, `county` | string | Derived from the point; may be null |
| `cong_district`, `senate_district`, `house_district`, `huc8`, `watershed_name` | string | Derived from the point |
| `site_url` | string | WIMN detail page |
| `activity`, `activity_list` | string | E.g. `Air Quality`, `Construction Stormwater`, `SSTS` |
| `mpca_id`, `mpca_id_list` | string | Permit, registration or leak-site numbers (`02700064`, `C00027249`, `L4245`) |
| `program_code_list`, `program_name`, `program_name_list` | string | `AQ`, `ST`, `SS` ... |
| `industrial_classification` | string | NAICS title, trailing space |
| `ic_flag` | `Y`/`N` | Institutional control on the site |
| `latitude`, `longitude` | double | Method in `coord_collect_method_code`/`_name` (GPS, address match, zip centroid) |

There is no owner, permit issue or expiry date, or status beyond `active_flag`. The `*_list` fields separate items
with `; ` (checked live 2026-12-07: 27,204 sites list more than one activity, and then `activity` is `Multiple
Activities`); an item can hold a comma (`Petroleum Remediation, Leak Site`). `site_id` is unique, whole and never
null, and `active_flag` and `ic_flag` are always `Y` or `N` (live counts, 2026-12-07). The layer has no
`editingInfo` edit date, and its objectids run 1 to the row count, so a republish renumbers them.

## Terms

Metadata (`download/326/metadata.pdf`): "Access Constraints: None"; "Use Constraints: Redistribution Conditions: If
you obtain data from the MPCA, it is understood that you and/or your organization have the right to use them for any
purpose. If you transmit or provide these data in any form to another user, the data should be accompanied by all
documentation provided with the original data set including the full metadata record." Tool results should link the
metadata record. "Maintenance and Update Frequency: As needed"; "Site locations and attributes are updated on a
continual basis as new information is obtained." No fee, no bot clause; the Commons host served the queries without
a challenge.

## Ingestion notes

- Stored: site names join to contract_awards, payments and licenses by `name_norm`, and alerts report new sites.
- About 96 pages a full refresh; at roughly 600 bytes a row, about 115 MB in D1.
- `src/ingest/mpca-wimn.ts` reads the whole layer weekly by objectid across ticks (about 1,300 D1 batches, so two
  ticks), stamping `source_as_of` with the pass's fetch time since the layer has no edit date. `state_pin` is set at
  write time when exactly one live parcel has the site's `address_norm`. Sites a pass did not see are marked
  removed only when the pass wrote at least as many sites as the layer's count; otherwise the next tick starts a
  new pass, so a renumbering republish never withdraws sites.
- Other MPCA Commons layers add permit detail when needed: MPCA Air Quality Permits
  (`download/274/aq_permits.csv`), Industrial Stormwater Permits (`download/322/isw_permits.csv`) and MPCA Agency
  Interests (`download/325`).
