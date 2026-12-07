# Open Parcels in Minnesota

Created: 2026-12-06 · Last updated: 2026-12-07

Statewide parcel compilation by MnGeo from the counties that opt in (60 of 87 on 2026-12-06, all 7 metro
counties among them), mapped to the
[GAC parcel data standard](https://www.mngeo.state.mn.us/committee/standards/parcel_attrib/parcel_attrib.html).
Hub page: <https://gis.data.mn.gov/datasets/open-parcels-in-minnesota> (ArcGIS item
`69148d3959194a05a23964cc60f6517b`). Registry entry: `open-parcels`.

## Terms

- Item license (`licenseInfo`, metadata `useLimit` and `othConsts`): "Please view MnGeo's data disclaimer:
  https://mn.gov/mngeo/gis-data-and-maps/disclaimer.jsp. Users should consult county websites for original
  county data for the most up-to-date and accurate parcel data."
- [MnGeo disclaimer](https://mn.gov/mngeo/gis-data-and-maps/disclaimer.jsp), Redistribution Conditions: "In
  obtaining this data from MnGeo, it is understood that you and/or your organization have the right to use it
  for any purpose. ... If you transmit or provide the data to another user, it is your responsibility to provide
  appropriate content, limitation, warranty, and liability information as you see fit."
- Same page, Disclaimer of Warranties: "THE USER ACCEPTS THE DATA AS IS AND ASSUMES ALL RISKS ASSOCIATED WITH ITS
  USE."
- Item description: "This dataset is NOT suitable for accurate boundary determination."
- robots.txt: `enterprise.gisdata.mn.gov/robots.txt` is 404 (no rules for the API host).
  `gis.data.mn.gov/robots.txt` sets `Crawl-delay: 60` and disallows `/sites/`, `/admin/`, `/sessions/`,
  `/groups/`, `/people/`, `/workspace/`; ingestion never calls that host.

Result: `automation_allowed: yes`. Tool answers should carry the "as is, not for boundary determination,
check the county site" notice.

## Endpoints

Base: `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mngeo/plan_parcels_open/FeatureServer`
(ArcGIS Enterprise, no auth).

| Endpoint                                       | Use                                                                 |
| ---------------------------------------------- | ------------------------------------------------------------------- |
| `GET {base}?f=json`                            | Service info                                                        |
| `GET {base}/0?f=json`                          | Layer info: fields, `maxRecordCount` 2000, pagination supported     |
| `GET {base}/0/query`                           | Records. The Hub page sends the same query as `POST`                |
| `GET operations.gis.data.mn.gov/api/publicdownload/download/511/plan_parcels_open.gpkg` | GeoPackage of the whole state (bulk) |
| `GET .../511/plan_parcels_open.zip`            | Compressed file geodatabase (bulk)                                  |
| `GET .../511/metadata.pdf`                     | Metadata                                                            |
| `GET www.arcgis.com/sharing/rest/content/items/69148d3959194a05a23964cc60f6517b` (`/data`, `/info/metadata/metadata.xml`) | Item record, license text, metadata XML |

Query params used: `where` (e.g. `co_name='Hennepin'`), `outFields=*`, `returnGeometry=false`,
`returnCentroid=true`, `outSR=4326`, `orderByFields=objectid`, `resultOffset`, `resultRecordCount` (≤ 2000),
`returnCountOnly=true`, `groupByFieldsForStatistics` with `outStatistics`, `f=json`.

Pagination: `resultOffset` + `resultRecordCount`, ordered by `objectid`; `exceededTransferLimit: true` means more
pages. A full load is about 1,360 pages. Paging per county (`where=co_name=...`) keeps a cursor small:
`(co_name, last objectid)` with `where=co_name='X' AND objectid > N`.

## Size and freshness (2026-12-06)

- 2,714,537 records (`returnCountOnly`); per-county counts in `samples/open-parcels/stats-by-county.json`
  (Hennepin 447,044; St. Louis 186,323; Ramsey 172,178; Dakota 154,315; Anoka 140,221).
- Updated quarterly; item modified 2026-12-02. Source dates vary by county.
- No reliable modified-since field: `edit_date` is mostly null, `exp_date` is the county export date. Full
  refresh each quarter, comparing `content_hash` so unchanged rows write nothing.

## Fields

All strings unless noted. Dates are epoch milliseconds (UTC).

- IDs: `objectid` (int, changes between releases, do not use as key), `county_pin`, `state_pin` (`<co_code>-<county_pin>`,
  stable key).
- Site address (parsed): `anumberpre`, `anumber` (int), `anumbersuf`, `st_pre_mod`, `st_pre_dir`, `st_pre_typ`,
  `st_pre_sep`, `st_name`, `st_pos_typ`, `st_pos_dir`, `st_pos_mod`, `sub_type1`, `sub_id1`, `sub_type2`,
  `sub_id2`, `zip`, `zip4`, `ctu_name` (city/township), `ctu_id_txt` (GNIS id), `postcomm`, `co_code` (FIPS,
  e.g. `27053`), `co_name`, `state_code`.
- Legal: `lot`, `block`, `plat_name`, `abb_legal`, `section`, `township`, `range`, `range_dir`, `prin_mer`
  (small ints).
- Owner and taxpayer (people data, stored as published): `owner_name`, `owner_more`, `own_add_l1`–`own_add_l4`,
  `tax_name`, `tax_add_l1`–`tax_add_l4`.
- Value and tax: `emv_land`, `emv_bldg`, `emv_total`, `tax_capac`, `total_tax`, `spec_asses` (ints), `tax_year`,
  `mkt_year` (small ints, often 0), `homestead`, `tax_exempt`, `green_acre`, `open_space`, `ag_preserv`,
  `agpre_enrd`, `agpre_expd` (dates).
- Use: `useclass1`–`useclass4`, `xuseclass1`–`xuseclass4`, `multi_uses`, `ownership`.
- Building: `dwell_type`, `home_style`, `fin_sq_ft`, `garage`, `garagesqft`, `basement`, `heating`, `cooling`,
  `year_built`, `num_units`.
- Sale: `sale_date` (date), `sale_value` (int).
- Other: `landmark`, `acres_poly`, `acres_deed` (double), `school_dst`, `wshd_dst`, `edit_date`, `exp_date`
  (dates), `polyptrel`, `n_standard`, `Shape__Area`, `Shape__Length`.

## Quirks

- `sale_date` is null in 49 of 60 counties; the item notes "recent changes in date/time fields ... resulted in
  date fields being empty". Anoka's max `sale_date` is in year 3010 and Ramsey's in 2034: reject dates after the
  fetch date.
- Name fields are title-cased by the compiler (`Jb Grove Llc`); `owner_name` may be a business.
- Field coverage varies by county (`n_standard`, many building fields 0 or `Unknown`).
- Geometry is UTM 15N (wkid 26915) by default; ask for `outSR=4326` and `returnCentroid=true` and keep polygons
  out of D1.
- 27 counties are not in the dataset; their parcels need county sources.
- 11,494 non-metro parcels (0.7%, 2026-12-07) have no `county_pin` and a `state_pin` that is only the county code
  (objectid 258 in Koochiching: `27071-`, no address); there is no PIN to recover, so the loader skips each one and
  counts it in `rows_skipped`, as `metrogis-parcels` does.
