# Endpoint Catalog

Created: 2026-12-06 · Last updated: 2026-12-10

Every endpoint, bulk file or page MNdex calls or has documented, what it costs to reach, where the
knowledge comes from, and which MCP tool reads its data. Discovery (`docs/discovery-prompt.md`) adds a
section per source as it evaluates it; `sources/registry.yaml` holds the source-level facts and
`docs/sources/<id>.md` the field lists.

`pnpm tracker` turns this file into `docs/endpoint-tracker.html` (gitignored): one row per method and URL,
with each step from discovery to live, read from the repo or ticked in `docs/endpoint-status.json`. Every
method is colored the same way.

In the Tool column, name each MCP tool in backticks (`mndex_...`); `not built` means no tool reads the
row's data yet. The tracker flags a named tool that no file under `src/` registers.

## Legend

**Method**: the HTTP method, any of `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `QUERY`; several are
comma-separated. Every endpoint found is recorded, whatever its method.

**Path**: the full URL in backticks; several are comma-separated. The query string may be shown, but a
row is keyed by method, origin and path only.

**Class**:

- `open`: no account, key or fee.
- `key`: a free API key or token is needed (`needs-human` until the owner gets one).
- `login`: only behind an account (`needs-human`; never automated by discovery).
- `paid`: a fee or license agreement is needed (`needs-human`; never ordered by discovery).
- `unclear`: reachable with no login, but robots.txt disallows it or the terms limit reuse or are unclear.
  Captured; the terms are quoted in `docs/sources/<id>.md` so the owner can decide on republishing.
- `blocked-terms`: the terms explicitly forbid automated access. Never fetched; the row records the
  endpoint, and `docs/access-options.md` the legal route (bulk agreement, subscription, data request).

**Evidence**: `docs` (the source's official API or file documentation), `sample` (a sample saved under
`samples/<source_id>/`), `capture` (recorded by `pnpm capture` in `captures/<source_id>/endpoints.json`).

## Sources

Each section is headed by the source id from `sources/registry.yaml`:

```markdown
### <source_id>

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
```

### open-parcels

| Method    | Path                                                                                                                         | Class  | Evidence              | Tool      |
| --------- | ---------------------------------------------------------------------------------------------------------------------------- | ------ | --------------------- | --------- |
| GET, POST | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mngeo/plan_parcels_open/FeatureServer`                   | `open` | docs, capture         | not built |
| GET, POST | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mngeo/plan_parcels_open/FeatureServer/0`                 | `open` | docs, capture         | not built |
| GET, POST | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mngeo/plan_parcels_open/FeatureServer/0/query`           | `open` | docs, sample, capture | not built |
| POST      | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mngeo/plan_parcels_open/FeatureServer/layers`            | `open` | capture               | not built |
| GET       | `https://operations.gis.data.mn.gov/api/publicdownload/download/511/plan_parcels_open.gpkg`                                  | `open` | docs                  | not built |
| GET       | `https://operations.gis.data.mn.gov/api/publicdownload/download/511/plan_parcels_open.zip`                                   | `open` | docs                  | not built |
| GET       | `https://operations.gis.data.mn.gov/api/publicdownload/download/511/metadata.pdf`                                            | `open` | docs                  | not built |
| GET       | `https://www.arcgis.com/sharing/rest/content/items/69148d3959194a05a23964cc60f6517b`                                         | `open` | docs, capture         | not built |
| GET       | `https://www.arcgis.com/sharing/rest/content/items/69148d3959194a05a23964cc60f6517b/data`                                    | `open` | capture               | not built |
| GET       | `https://www.arcgis.com/sharing/rest/content/items/69148d3959194a05a23964cc60f6517b/info/metadata/metadata.xml`              | `open` | docs, capture         | not built |
| POST      | `https://www.arcgis.com/sharing/rest/content/items/69148d3959194a05a23964cc60f6517b/groups`                                  | `open` | capture               | not built |
| GET       | `https://opendata.arcgis.com/api/v3/datasets`                                                                                | `open` | capture               | not built |
| GET       | `https://gis.data.mn.gov/datasets/open-parcels-in-minnesota`                                                                 | `open` | capture               | not built |

### metrogis-parcels

| Method    | Path                                                                                                       | Class  | Evidence              | Tool      |
| --------- | ---------------------------------------------------------------------------------------------------------- | ------ | --------------------- | --------- |
| GET       | `https://arcgis.metc.state.mn.us/data1/rest/services/parcels/Parcel_Points_Aggregate/FeatureServer`        | `open` | docs                  | not built |
| GET       | `https://arcgis.metc.state.mn.us/data1/rest/services/parcels/Parcel_Points_Aggregate/FeatureServer/0/query` | `open` | docs, sample          | not built |
| GET       | `https://arcgis.metc.state.mn.us/data1/rest/services/parcels/Parcel_Points/FeatureServer`                  | `open` | docs                  | not built |
| GET       | `https://arcgis.metc.state.mn.us/data1/rest/services/parcels/Parcel_Points/FeatureServer/0`                | `open` | docs                  | not built |
| GET       | `https://arcgis.metc.state.mn.us/data1/rest/services/parcels/Parcels_Aggregate/FeatureServer`              | `open` | docs                  | not built |
| GET, POST | `https://arcgis.metc.state.mn.us/data1/rest/services/parcels/Parcels/FeatureServer`                        | `open` | docs, capture         | not built |
| POST      | `https://arcgis.metc.state.mn.us/data1/rest/services/parcels/Parcels/FeatureServer/layers`                 | `open` | capture               | not built |
| GET       | `https://www.arcgis.com/sharing/rest/content/items/136b28bd0d874076b702ca55b9aafffc`                       | `open` | capture               | not built |
| GET       | `https://www.arcgis.com/sharing/rest/content/items/136b28bd0d874076b702ca55b9aafffc/info/metadata/metadata.xml` | `open` | capture          | not built |
| GET       | `https://www.arcgis.com/sharing/rest/content/items/9c1267487c5e48c287262c21665d0389`                       | `open` | docs                  | not built |
| GET       | `https://opendata.arcgis.com/api/v3/datasets/136b28bd0d874076b702ca55b9aafffc`                             | `open` | capture               | not built |
| GET       | `https://gis.data.mn.gov/maps/136b28bd0d874076b702ca55b9aafffc/about`                                      | `open` | capture               | not built |
| GET       | `https://metrogis.org/how-do-i-get/parcel-data`                                                            | `open` | docs                  | not built |

### dli-licenses

| Method | Path                                                                                             | Class  | Evidence     | Tool      |
| ------ | ------------------------------------------------------------------------------------------------ | ------ | ------------ | --------- |
| GET    | `https://secure.doli.state.mn.us/ccld/data/MNDLILicRegCertExport.zip`                            | `open` | docs         | not built |
| GET    | `https://secure.doli.state.mn.us/ccld/data/MNDLILicRegCertExport_Boiler.csv`                     | `open` | docs, sample | not built |
| GET    | `https://secure.doli.state.mn.us/ccld/data/MNDLILicRegCertExport_Building_Officials.csv`         | `open` | docs, sample | not built |
| GET    | `https://secure.doli.state.mn.us/ccld/data/MNDLILicRegCertExport_Contractor_Registrations.csv`   | `open` | docs, sample | not built |
| GET    | `https://secure.doli.state.mn.us/ccld/data/MNDLILicRegCertExport_Continuing_Education.csv`       | `open` | docs, sample | not built |
| GET    | `https://secure.doli.state.mn.us/ccld/data/MNDLILicRegCertExport_Electrical.csv`                 | `open` | docs, sample | not built |
| GET    | `https://secure.doli.state.mn.us/ccld/data/MNDLILicRegCertExport_Elevator.csv`                   | `open` | docs, sample | not built |
| GET    | `https://secure.doli.state.mn.us/ccld/data/MNDLILicRegCertExport_High_Pressure_Piping.csv`       | `open` | docs, sample | not built |
| GET    | `https://secure.doli.state.mn.us/ccld/data/MNDLILicRegCertExport_Manufactured_Structures.csv`    | `open` | docs, sample | not built |
| GET    | `https://secure.doli.state.mn.us/ccld/data/MNDLILicRegCertExport_Mechanical_Contractor_Bond.csv` | `open` | docs, sample | not built |
| GET    | `https://secure.doli.state.mn.us/ccld/data/MNDLILicRegCertExport_Plumbing.csv`                   | `open` | docs, sample | not built |
| GET    | `https://secure.doli.state.mn.us/ccld/data/MNDLILicRegCertExport_Residential_Contractors.csv`    | `open` | docs, sample | not built |
| GET    | `https://secure.doli.state.mn.us/ccld/data/MNDLILicRegCertExport_Water_Conditioning.csv`         | `open` | docs, sample | not built |
| GET    | `https://www.dli.mn.gov/license-and-registration-lookup`                                         | `open` | capture      | not built |
| GET    | `https://ims.dli.mn.gov/ims/Account/Login`                                                       | `login` | capture     | not built |

### osp-solicitations

| Method | Path                                                                                                                                | Class     | Evidence       | Tool      |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------- | --------- | -------------- | --------- |
| GET    | `https://osp.admin.mn.gov/GS-auto`                                                                                                  | `unclear` | docs, sample   | not built |
| GET    | `https://osp.admin.mn.gov/PT-auto`                                                                                                  | `unclear` | docs, sample   | not built |
| GET    | `https://mn.gov/admin/osp/vendors/solicitations-and-contract-opportunities/`                                                         | `unclear` | capture        | not built |
| GET    | `https://mn.gov/admin/osp/vendors/solicitations-and-contract-opportunities/contracts-expiring-in-7-months/`                           | `unclear` | docs           | not built |
| GET    | `https://guest.supplier.systems.state.mn.us/psc/fmssupap/SUPPLIER/ERP/c/NUI_FRAMEWORK.PT_LANDINGPAGE.GBL`                           | `login`   | docs           | not built |
| POST   | `https://mn.gov/c99a4269-161c-4242-a3f0-28d44fa6ce24`                                                                               | `unclear` | capture        | not built |
| GET    | `https://validate.perfdrive.com/d5bd5333eafe8b0ccd6023ba818d1aa6/`                                                                  | `unclear` | capture        | not built |

### questcdn

| Method | Path                                                     | Class           | Evidence | Tool      |
| ------ | -------------------------------------------------------- | --------------- | -------- | --------- |
| GET    | `https://qcpi.questcdn.com/cdn/posting/`                 | `blocked-terms` | docs     | not built |

### hennepin-procureware

| Method    | Path                                                         | Class     | Evidence        | Tool      |
| --------- | ------------------------------------------------------------ | --------- | --------------- | --------- |
| GET       | `https://hennepin.procureware.com/Bids`                      | `unclear` | docs            | not built |
| POST      | `https://hennepin.procureware.com/domain/Generic/Grid`       | `unclear` | sample, capture | not built |
| GET, POST | `https://hennepin.procureware.com/domain/Abe/RenderViewAjax` | `unclear` | capture         | not built |
| GET       | `https://hennepin.procureware.com/signalr/negotiate`         | `unclear` | capture         | not built |
| GET       | `https://hennepin.procureware.com/signalr/start`             | `unclear` | capture         | not built |
| POST      | `https://hennepin.procureware.com/signalr/send`              | `unclear` | capture         | not built |

### hennepin-supplier-portal

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://supplier.hennepin.us/` | `unclear` | docs | not built |
| GET    | `https://supplier.hennepin.us/psc/fprd/SUPPLIER/ERP/c/NUI_FRAMEWORK.PT_LANDINGPAGE.GBL` | `unclear` | docs | not built |
| GET, POST | `https://supplier.hennepin.us/psc/fprd/SUPPLIER/ERP/c/SCP_PUBLIC_MENU_FL.SCP_PUB_BID_CMP_FL.GBL` | `unclear` | sample | not built |
| POST   | `https://supplier.hennepin.us/psc/fprd/SUPPLIER/ERP/c/AUC_MANAGE_BIDS.AUC_RESP_INQ_AUC.GBL` | `unclear` | sample, capture | not built |
| GET    | `https://supplier.hennepin.us/psc/fprd/SUPPLIER/ERP/c/AUC_MANAGE_BIDS.AUC_RESP_INQ_DTL.GBL` | `unclear` | docs | not built |
| GET    | `https://supplier.hennepin.us/psc/fprd/SUPPLIER/ERP/c/HC_AUC.HC_BID_TABU_FL.GBL` | `unclear` | docs | not built |
| GET    | `https://supplier.hennepin.us/psc/fprd/SUPPLIER/ERP/s/WEBLIB_PTGPLT.ISCRIPT1.FieldFormula.IScript_GroupletBuilder` | `unclear` | capture | not built |
| GET    | `https://supplier.hennepin.us/psc/fprd/SUPPLIER/ERP/s/WEBLIB_PT_NAV.ISCRIPT1.FieldFormula.IScript_PT_NAV_INFRAME` | `unclear` | capture | not built |
| POST   | `https://supplier.hennepin.us/psc/fprd/SUPPLIER/ERP/s/WEBLIB_PT_NAV.ISCRIPT1.FieldFormula.IScript_PT_NAV_MRU_Update` | `unclear` | capture | not built |
| GET    | `https://supplier.hennepin.us/psc/fprd_newwin/SUPPLIER/ERP/c/NUI_FRAMEWORK.PTGPLT_APP_TILE_FL.GBL` | `unclear` | capture | not built |
| GET    | `https://supplier.hennepin.us/psc/fprd_newwin/SUPPLIER/ERP/c/PTGP_MENU.PTGP_GROUPLETS_FL.GBL` | `unclear` | capture | not built |

### demandstar

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.demandstar.com/app/agencies/minnesota/ramsey-county/procurement-opportunities/98cdb2f5-ed67-485d-8b2e-291e644403e5/` | `blocked-terms` | docs | not built |

### ramsey-county-opportunities

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.ramseycountymn.gov/businesses/doing-business-ramsey-county` | `unclear` | capture | not built |
| GET    | `https://www.ramseycountymn.gov/businesses/doing-business-ramsey-county/physician-services-lake-owasso-residence` | `unclear` | capture | not built |
| GET    | `https://www.ramseycountymn.gov/_next/data/fdf715e68fe4d29f7337675503343dde4493246d/en/businesses/doing-business-ramsey-county.json` | `unclear` | sample, capture | not built |
| GET    | `https://www.ramseycountymn.gov/_next/data/fdf715e68fe4d29f7337675503343dde4493246d/en/businesses/doing-business-ramsey-county/physician-services-lake-owasso-residence.json` | `unclear` | sample, capture | not built |
| GET    | `https://www.ramseycountymn.gov/_next/data/fdf715e68fe4d29f7337675503343dde4493246d/en.json` | `unclear` | capture | not built |
| GET    | `https://www.ramseycountymn.gov/_next/data/fdf715e68fe4d29f7337675503343dde4493246d/en/businesses.json` | `unclear` | capture | not built |
| GET    | `https://content.ramseycountymn.gov/api/alerts/www` | `unclear` | capture | not built |
| GET    | `https://cdn.weglot.com/projects-settings/0dd01dd46e07b593cf78209a175e57e55.json` | `unclear` | capture | not built |
| POST   | `https://www.ramseycountymn.gov/cdn-cgi/challenge-platform/h/g/jsd/oneshot/8eb8d769d22a/0.7658049448407306:1796553321:o2oGcDbndVHqzv9zJc57hUH0N2ruE97IVRr1t7c9Zss/a65aecf82df8efcf` | `unclear` | capture | not built |
| GET    | `https://www.ramseycountymn.gov/api/search/archived-documents` | `unclear` | capture | not built |
| GET    | `https://www.ramseycountymn.gov/api/search/articles` | `unclear` | capture | not built |
| GET    | `https://www.ramseycountymn.gov/api/search/documents` | `unclear` | capture | not built |
| GET    | `https://www.ramseycountymn.gov/api/search/events` | `unclear` | capture | not built |
| GET    | `https://www.ramseycountymn.gov/api/search/events/date` | `unclear` | capture | not built |
| GET    | `https://search-api.swiftype.com/api/v1/public/engines/search.json` | `unclear` | capture | not built |

### dakota-county-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://dakotacountymn.gov/businesses/bid-proposals-information` | `unclear` | capture | not built |
| GET    | `https://dakotacountymn.gov/businesses/bid-proposals-information/fiber-locating-services` | `unclear` | capture | not built |
| GET    | `https://dakotacountymn.gov/content/mndakotacountywebsite/us/en/main/businesses/bid-proposals-information.model.json` | `unclear` | sample | not built |
| GET    | `https://dakotacountymn.gov/content/mndakotacountywebsite/us/en/main/businesses/bid-proposals-information/fiber-locating-services.model.json` | `unclear` | sample | not built |
| GET    | `https://dakotacountymn.gov/sitemap.xml` | `unclear` | docs | not built |
| GET    | `https://dakotacountymn.gov/content/dam/site/main/documents/purchasing/rfp-documents/RFPFiberLocatingServices.pdf` | `unclear` | docs | not built |
| GET    | `https://dakotacountymn.gov/libs/granite/csrf/token.json` | `unclear` | capture | not built |
| GET    | `https://docaccess.com/domains/dakotacountymn.gov/domain.json` | `unclear` | capture | not built |
| POST   | `https://adobedc.demdex.net/ee/v1/interact` | `unclear` | capture | not built |
| GET    | `https://dakotacountymn.gov/api/assets/` | `unclear` | capture | not built |
| GET    | `https://dakotacountymn.gov/api/core/bitstreams/` | `unclear` | capture | not built |
| GET    | `https://dakotacountymn.gov/api/sharepoint` | `unclear` | capture | not built |

Dakota's construction and transportation bids are on QuestCDN (groups `7956508` and `6261`), catalogued under
`questcdn`.

### anoka-county-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.anokacountymn.gov/288/Current-Bids-and-Proposals` | `unclear` | sample, capture | not built |
| GET    | `https://www.anokacountymn.gov/338/Advertisements-for-Bid` | `unclear` | sample, capture | not built |
| GET    | `https://www.anokacountymn.gov/DocumentCenter/View/44527` | `unclear` | docs | not built |
| GET    | `https://www.anokacountymn.gov/Bids.aspx` | `unclear` | capture | not built |
| GET    | `https://www.anokacountymn.gov/antiforgery` | `unclear` | capture | not built |
| GET    | `https://www.anokacountymn.gov/api/v1/SplashModal/Get` | `unclear` | capture | not built |
| GET    | `https://www.anokacountymn.gov/Pages/MenuMain/HiddenMainSubMenus` | `unclear` | capture | not built |
| GET    | `https://www.anokacountymn.gov/Toggle` | `unclear` | capture | not built |
| GET    | `https://www.anokacountymn.gov/api/assets/` | `unclear` | capture | not built |
| GET    | `https://www.anokacountymn.gov/api/core/bitstreams/` | `unclear` | capture | not built |
| GET    | `https://www.anokacountymn.gov/api/sharepoint` | `unclear` | capture | not built |
| GET    | `https://www.anokacountymn.gov/Services/ValidateEmail.ashx` | `unclear` | capture | not built |
| GET    | `https://docaccess.com/domains/anokacountymn.gov/domain.json` | `unclear` | capture | not built |
| POST   | `https://www.google-analytics.com/g/collect` | `unclear` | capture | not built |

Anoka's highway plans are on QuestCDN (group `6091`), catalogued under `questcdn`; its bid documents are on
Public Purchase, catalogued under `public-purchase`.

### public-purchase

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://publicpurchase.com/gems/anokacounty,mn/buyer/public/home` | `blocked-terms` | docs | not built |

### washington-county-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://washingtoncountymn.gov/bids.aspx` | `unclear` | sample, capture | not built |
| GET    | `https://washingtoncountymn.gov/DocumentCenter/View/80256` | `unclear` | docs | not built |
| GET    | `https://washingtoncountymn.gov/antiforgery` | `unclear` | capture | not built |
| GET    | `https://washingtoncountymn.gov/api/v1/SplashModal/Get` | `unclear` | capture | not built |
| GET    | `https://washingtoncountymn.gov/Pages/MenuMain/HiddenMainSubMenus` | `unclear` | capture | not built |
| GET    | `https://washingtoncountymn.gov/Toggle` | `unclear` | capture | not built |
| GET    | `https://washingtoncountymn.gov/api/assets/` | `unclear` | capture | not built |
| GET    | `https://washingtoncountymn.gov/api/core/bitstreams/` | `unclear` | capture | not built |
| GET    | `https://washingtoncountymn.gov/api/sharepoint` | `unclear` | capture | not built |
| GET    | `https://washingtoncountymn.gov/Services/ValidateEmail.ashx` | `unclear` | capture | not built |
| GET    | `https://docaccess.com/domains/washingtoncountymn.gov/domain.json` | `unclear` | capture | not built |

`/bids.aspx` takes `bidID` for one bid and `CatID`, `txtSort`, `showAllBids` for the list; one row covers all.

### scott-county-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.scottcountymn.gov/` | `unclear` | capture | not built |
| GET    | `https://www.scottcountymn.gov/bids.aspx` | `unclear` | docs | not built |
| POST   | `https://www.scottcountymn.gov/cdn-cgi/challenge-platform/h/g/jsd/oneshot/8eb8d769d22a/0.8649311044632172:1796571319:8wRtaT7lkM90gW1BR2ijpG0UchFGxOjqteQY_GyTmJI/a65cb1062b7d4bce` | `unclear` | capture | not built |

Every page returns a Cloudflare block to MNdex; `/bids.aspx` is the likely bids page, not confirmed
(`docs/sources/scott-county-bids.md`).

### carver-county-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.carvercountymn.gov/government/requests-for-bids-and-proposals` | `unclear` | capture | not built |
| GET    | `https://www.carvercountymn.gov/government/requests-for-bids-and-proposals/rfp-archive` | `unclear` | sample | not built |
| GET    | `https://www.carvercountymn.gov/Home/Components/RFP/RFP/306/3369` | `unclear` | sample | not built |
| GET    | `https://www.carvercountymn.gov/home/showpublisheddocument/28711/639155643421330000` | `unclear` | docs | not built |
| GET    | `https://connex.rtvision.com/contracts/out-for-bid` | `login` | docs | not built |
| GET    | `https://api.userway.org/api/a11y-data/v0/page/https%3A%2F%2Fwww.carvercountymn.gov%2Fgovernment%2Frequests-for-bids-and-proposals%2Frfp-archive%2F-npage-2/DESKTOP/WIDGET_OFF/status` | `unclear` | capture | not built |
| POST   | `https://api.userway.org/api/v1/tunings/ZPSIRjZtfS` | `unclear` | capture | not built |
| GET    | `https://docaccess.com/domains/carvercountymn.gov/domain.json` | `unclear` | capture | not built |
| GET    | `https://settings.luckyorange.com/5ae36b18` | `unclear` | capture | not built |

The archive pages (`/-npage-<n>`) and sort paths (`/-sortn-<column>/-sortd-<dir>`) share the archive row.
Akamai returns 403 outside a real browser.

### connex

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| QUERY, GET | `https://connex.rtvision.com/api/contract/list-out-for-bid` | `unclear` | sample, capture | not built |
| QUERY, GET | `https://connex.rtvision.com/api/contract/list-upcoming` | `unclear` | sample | not built |
| QUERY, GET | `https://connex.rtvision.com/api/contract/list-awarded` | `unclear` | sample, capture | not built |
| GET    | `https://connex.rtvision.com/api/contract/69335` | `unclear` | sample, capture | not built |
| QUERY  | `https://connex.rtvision.com/api/option/agency` | `unclear` | capture | not built |
| GET    | `https://connex.rtvision.com/api/auth/terms` | `unclear` | docs | not built |
| GET    | `https://connex.rtvision.com/api/synergy/bidvault` | `unclear` | capture | not built |
| GET    | `https://connex.rtvision.com/contracts/out-for-bid` | `unclear` | capture | not built |
| GET    | `https://connex.rtvision.com/contract/out-for-bid/69335` | `unclear` | capture | not built |
| GET    | `https://connex.rtvision.com/contract/awarded/57356` | `unclear` | capture | not built |
| GET    | `https://mn-ci-bloomington.app.rtvision.com/api/table/construction/public:contract/208` | `unclear` | capture | not built |
| GET    | `https://mn-ci-bloomington.app.rtvision.com/api/table/core/formSelect:organization/924` | `unclear` | capture | not built |
| QUERY  | `https://mn-ci-bloomington.app.rtvision.com/api/table/construction/plan-holder` | `unclear` | sample, capture | not built |
| QUERY  | `https://mn-ci-bloomington.app.rtvision.com/api/table/construction/public:bid-tab` | `unclear` | capture | not built |
| QUERY  | `https://mn-ci-bloomington.app.rtvision.com/api/table/construction/ad-for-bid` | `unclear` | capture | not built |
| QUERY  | `https://mn-ci-bloomington.app.rtvision.com/api/table/construction/addendum` | `unclear` | capture | not built |
| QUERY  | `https://mn-ci-bloomington.app.rtvision.com/api/table/construction/project` | `unclear` | capture | not built |

The contract id rows stand for `/api/contract/<id>` and `/contract/<list>/<id>`; the Bloomington rows stand for
every agency's OneOffice site (`<appSite.fqdn>`). `captures/connex/endpoints.json` also holds about 100
script-only paths from the app bundle (auth, plan downloads, bidding), all behind a login.

### minneapolis-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://comet-fs.ci.minneapolis.mn.us/psc/supplier/SUPPLIER/ERP/c/SCP_PUBLIC_MENU_FL.SCP_PUB_BID_CMP_FL.GBL` | `unclear` | sample, capture | not built |
| POST   | `https://comet-fs.ci.minneapolis.mn.us/psc/supplier/SUPPLIER/ERP/c/SCP_PUBLIC_MENU_FL.SCP_PUB_BID_CMP_FL.GBL` | `unclear` | capture | not built |
| POST   | `https://comet-fs.ci.minneapolis.mn.us/cdn-cgi/challenge-platform/h/g/jsd/oneshot` | `unclear` | capture | not built |
| GET    | `https://www.minneapolismn.gov/business-services/doing-business-with-the-city/bids-rfps/` | `unclear` | sample | not built |
| GET    | `https://www.minneapolismn.gov/business-services/doing-business-with-the-city/bids-rfps/future-opportunties/` | `unclear` | sample | not built |
| GET    | `https://www.minneapolismn.gov/business-services/doing-business-with-the-city/bid-tabulations/` | `unclear` | sample, capture | not built |
| GET    | `https://www.minneapolismn.gov/media/-www-content-assets/documents/bid-tabulations/Bid-Tab-Event-4339---PW---Folwell-Safe-Routes-to-School.pdf` | `unclear` | sample | not built |
| GET    | `https://www.minneapolismn.gov/media/minneapolismngov/site-assets/javascript/site-wide-notices/emergency-en.json` | `unclear` | capture | not built |

The eSupplier rows sit behind a Cloudflare managed challenge (the `cdn-cgi` row); the POST is the PeopleSoft
postback for sorting and "Go to Event", which returned 403. The PDF row stands for every tabulation PDF.
`captures/minneapolis-bids/endpoints.json` also holds the page's analytics and ad beacons, which carry no data.

### saint-paul-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://sms-stpaul-prd.inforcloudsuite.com/sso/SSOServlet?_action=LOGINASSERT&_serviceName=FSM.IEFINAPP.SUPPLYMANAGEMENTSUPPLIER&_ssoTenant=STPAUL_PRD` | `unclear` | sample | `mndex_new_bids`, `mndex_search_bids` |
| GET    | `https://www.stpaulbids.com/` | `unclear` | sample, capture | not fetched (the link shown with each bid) |
| GET    | `https://sms-stpaul-prd.inforcloudsuite.com/fsm/SupplyManagementSupplier/land/99-2` | `unclear` | sample, capture | not built |
| GET    | `https://sms-stpaul-prd.inforcloudsuite.com/fsm/SupplyManagementSupplier/menu/XiSupplierHome` | `unclear` | sample, capture | not built |
| GET    | `https://sms-stpaul-prd.inforcloudsuite.com/fsm/SupplyManagementSupplier/list/SourcingEvent.XiOpenForBid` | `unclear` | sample | not built |
| GET    | `https://sms-stpaul-prd.inforcloudsuite.com/fsm/SupplyManagementSupplier/list/SourcingEvent.XiAllEvents` | `unclear` | sample, capture | `mndex_new_bids`, `mndex_search_bids` |
| GET    | `https://sms-stpaul-prd.inforcloudsuite.com/fsm/SupplyManagementSupplier/list/SourcingEvent.XiEventPlanHolders` | `unclear` | capture | not built |
| GET    | `https://sms-stpaul-prd.inforcloudsuite.com/fsm/SupplyManagementSupplier/list/SourcingEvent.EventsForBidTabulation` | `unclear` | sample, capture | not built |
| GET    | `https://sms-stpaul-prd.inforcloudsuite.com/fsm/SupplyManagementSupplier/form/SourcingEvent%5BByCompany%5D%281%2C1778%29.XiSupplierPortalSummary` | `unclear` | sample, capture | `mndex_new_bids`, `mndex_search_bids` |
| GET    | `https://sms-stpaul-prd.inforcloudsuite.com/fsm/SupplyManagementSupplier/form/SourcingEvent.XiSupplierPortalSummary` | `unclear` | capture | not built |
| POST   | `https://sms-stpaul-prd.inforcloudsuite.com/fsm/SupplyManagementSupplier/form/SourcingEvent%5BByCompany%5D%281%2C1778%7CNotificationStatus%3D2%29` | `unclear` | capture | not built |
| GET    | `https://sms-stpaul-prd.inforcloudsuite.com/fsm/SupplyManagementSupplier/list/SourcingEventAttachment.ListAttachmentCardList` | `unclear` | sample, capture | not built |
| GET    | `https://sms-stpaul-prd.inforcloudsuite.com/fsm/SupplyManagementSupplier/list/SourcingEventPlanHolder.PlanHoldersCardList` | `unclear` | sample, capture | not built |
| GET    | `https://sms-stpaul-prd.inforcloudsuite.com/fsm/SupplyManagementSupplier/list/SourcingEventPlanHolder.PrimeContractorListSupplier` | `unclear` | capture | not built |
| GET    | `https://sms-stpaul-prd.inforcloudsuite.com/fsm/SupplyManagementSupplier/list/SourcingEventContact.ListContactCardList` | `unclear` | capture | not built |
| GET    | `https://sms-stpaul-prd.inforcloudsuite.com/fsm/SupplyManagementSupplier/list/SourcingEventQandA.SupplierQAndACardList` | `unclear` | capture | not built |
| GET    | `https://sms-stpaul-prd.inforcloudsuite.com/fsm/SupplyManagementSupplier/list/SourcingEventQuestion.SupplierQuestionsCardList` | `unclear` | capture | not built |
| GET    | `https://sms-stpaul-prd.inforcloudsuite.com/fsm/SupplyManagementSupplier/navigation/SourcingEvent%5BByCompany%5D%281%2C1750%29.BidTabulation` | `unclear` | sample | not built |
| GET    | `https://sms-stpaul-prd.inforcloudsuite.com/fsm/SupplyManagementSupplier/list/LandingPageWidget.LandingPageWidgetPreviewList` | `unclear` | capture | not built |
| GET    | `https://sms-stpaul-prd.inforcloudsuite.com/fsm/SupplyManagementSupplier/apps` | `unclear` | capture | not built |
| GET, POST | `https://sms-stpaul-prd.inforcloudsuite.com/fsm/SupplyManagementSupplier/banner/home` | `unclear` | capture | not built |
| GET    | `https://sms-stpaul-prd.inforcloudsuite.com/ssoconfig/SSOCfgInfoServlet` | `unclear` | capture | not built |

The event-specific rows (event 1778, event 1750) stand for every event: the path carries
`SourcingEvent[ByCompany](<company>,<event>)`. The `BidTabulation` row returns a PDF built on request. `apps`,
`banner/home` (the POST is telemetry), `LandingPageWidget` and `SSOCfgInfoServlet` are app-shell calls with no
records. The capture's `developer.mozilla.org` script find is not an endpoint.

### rochester-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.rochestermn.gov/business-development/bid-proposal-requests/` | `unclear` | sample, capture | not built |
| GET    | `https://media-002-us.cdn.govstack.com/rochestermn-us/media/tp0fomzl/rfq_link_10_2.pdf` | `unclear` | sample | not built |
| GET    | `https://www.rochestermn.gov/privacy-policy/` | `unclear` | sample | not built |
| GET    | `https://www.rochestermn.gov/search` | `unclear` | capture | not built |
| GET    | `https://www.rochestermn.gov/api/assets/`, `https://www.rochestermn.gov/api/core/bitstreams/`, `https://www.rochestermn.gov/api/sharepoint` | `unclear` | capture | not built |
| GET    | `https://bidvault.uccs.com/` | `login` | sample, capture | not built |
| GET    | `https://bidvault.uccs.com/api/auth/expires` | `login` | capture | not built |
| GET    | `https://bidvault.uccs.com/api/table/construction/public:contract`, `https://bidvault.uccs.com/api/table/construction/contract`, `https://bidvault.uccs.com/api/table/construction/project` | `login` | capture | not built |
| GET    | `https://bidvault.uccs.com/api/auth/login`, `https://bidvault.uccs.com/api/auth/session`, `https://bidvault.uccs.com/api/oauth2/token` | `login` | capture | not built |
| GET    | `https://bidvault.uccs.com/api/synergy/connex`, `https://bidvault.uccs.com/api/synergy/connex/agency` | `login` | capture | not built |
| POST   | `https://bidvault.uccs.com/api/sentry-tunnel` | `login` | capture | not built |

The capture also lists about 70 more bidVAULT `/api/table/...` and `/api/settings/...` paths mined from its
scripts (journals, payments, documents, users); all sit behind the bidVAULT login and are not listed one by
one. The `/rochestermn.gov/api/...` paths are script finds from the GovStack theme, not called on load.
Rochester's OneOffice bidding and awards are catalogued under `connex`, airport plans under `questcdn`.

### duluth-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://duluthmn.gov/purchasing/bids-request-for-proposals/` | `unclear` | sample, capture | not built |
| GET    | `https://duluthmn.gov/media/rvtlrn4n/26-aa03-bid-summary.pdf` | `unclear` | sample | not built |
| GET    | `https://duluthmn.gov/disclaimers/` | `unclear` | sample | not built |
| GET    | `https://duluthmn.gov/api/assets/`, `https://duluthmn.gov/api/core/bitstreams/`, `https://duluthmn.gov/api/sharepoint` | `unclear` | capture | not built |
| GET    | `https://www.bidexpress.com/` | `login` | docs | not built |

The bid summary row stands for every `/media/<key>/<name>.pdf` document the page links (2,078). The
`/api/...` paths are script finds from the site theme, not called on load.

### bloomington-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.bloomingtonmn.gov/pur/bids-and-requests-proposals-advertisement` | `unclear` | sample, capture | not built |
| GET    | `https://www.bloomingtonmn.gov/fin/bids/26-56-it-ticketing-system` | `unclear` | sample | not built |
| GET    | `https://www.bloomingtonmn.gov/api/assets/`, `https://www.bloomingtonmn.gov/api/core/bitstreams/`, `https://www.bloomingtonmn.gov/api/sharepoint` | `unclear` | capture | not built |

The detail row stands for every `/fin/bids/<slug>` and `/pur/bids/<slug>` page. The `/api/...` paths are
script finds, not called on load. Bloomington's construction contracts are catalogued under `connex`.

### bids-and-tenders

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://bloomingtonmn.bidsandtenders.net/Module/Tenders/en/Tender/Detail/384c207b-0038-47b9-881e-d7c8b9c900b3` | `blocked-terms` | docs | not built |
| GET    | `https://bloomingtonmn.bidsandtenders.net/Module/Tenders/sitemap.xml` | `blocked-terms` | docs | not built |

Rows come from links on the Bloomington page and the portal's robots.txt; never fetched.

### brooklyn-park-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.brooklynpark.org/wp-json/wp/v2/pages?slug=bids-rfps` | `unclear` | sample | not built |
| GET    | `https://www.brooklynpark.org/city-information/bids-rfps/` | `unclear` | capture | not built |
| GET    | `https://www.brooklynpark.org/wp-json/wp/v2/pages?slug=terms-of-use` | `unclear` | sample | not built |
| GET    | `https://www.brooklynpark.org/wp-content/uploads/2026/10/Brooklyn_Park_Community_Development_Software_RFP.pdf` | `unclear` | docs | not built |

The upload row stands for every bid packet and addendum PDF. Construction bids are on QuestCDN (group 7073,
catalogued under `questcdn`) and awards under `connex`.

### plymouth-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.plymouthmn.gov/departments/public-works/project-spotlight/projects-out-to-bid` | `unclear` | sample | not built |
| GET    | `https://www.plymouthmn.gov/home/showpublisheddocument/29773/639305840302900000` | `unclear` | docs | not built |
| GET    | `https://www.plymouthmn.gov/Shared/GetFontSizeCookie` | `unclear` | capture | not built |
| GET    | `https://www.plymouthmn.gov/about/digital-accessibility-privacy-policy-and-notices` | `unclear` | docs | not built |
| GET    | `https://www.plymouthmn.gov/robots.txt` | `unclear` | docs | not built |
| GET    | `https://qap.questcdn.com/qap/projects/prj_browse/ipp_browse_grid.html` | `blocked-terms` | docs | not built |

All plymouthmn.gov rows return 403 to plain HTTP (Akamai) and were read in a Playwright browser. The document
row stands for every `/home/showpublisheddocument/<docId>/<version>` PDF. The QuestCDN row is Plymouth's plan
room (provider 7545), linked from the page and never fetched.

### woodbury-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.woodburymn.gov/bids.aspx` | `unclear` | capture | not built |
| GET    | `https://www.woodburymn.gov/documentcenter/view/4379` | `unclear` | docs | not built |

No bid listing exists: `/bids.aspx` returns the custom 404 in a browser and 403 (Cloudflare) to plain HTTP.
The site search page calls `/Search/Results?searchPhrase=<text>&pageNumber=1&perPage=10&departmentId=-1`
(seen in the browser's request log, not in the saved capture); a `fetch()` of it from the page got the
Cloudflare block. The Document Center row is a 2025 RFP PDF found by
search.

### maple-grove-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.maplegrovemn.gov/bids.aspx` | `unclear` | sample, capture | not built |
| GET    | `https://www.maplegrovemn.gov/site/copyright` | `unclear` | sample | not built |
| GET    | `https://www.maplegrovemn.gov/RSSFeed.aspx` | `unclear` | docs | not built |
| GET    | `https://www.maplegrovemn.gov/antiforgery`, `https://www.maplegrovemn.gov/api/v1/SplashModal/Get`, `https://www.maplegrovemn.gov/Pages/MenuMain/HiddenMainSubMenus`, `https://www.maplegrovemn.gov/Toggle` | `unclear` | capture | not built |
| GET    | `https://www.maplegrovemn.gov/api/assets/`, `https://www.maplegrovemn.gov/api/core/bitstreams/`, `https://www.maplegrovemn.gov/api/integrated-report`, `https://www.maplegrovemn.gov/api/integrated-report-action`, `https://www.maplegrovemn.gov/api/sharepoint`, `https://www.maplegrovemn.gov/Services/ValidateEmail.ashx` | `unclear` | capture | not built |

The `bids.aspx` row covers the open list, the all-bids list
(`?CatID=showStatus&txtSort=Category&showAllBids=on`) and each bid (`?bidID=<id>`). The RSS row is from robots.txt,
never fetched. The `/api/...` and `.ashx` paths are CivicPlus script finds, not called on load.

### lakeville-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.lakevillemn.gov/bids.aspx` | `unclear` | sample, capture | not built |
| GET    | `https://www.lakevillemn.gov/DocumentCenter/View/18506` | `unclear` | docs | not built |
| GET    | `https://www.lakevillemn.gov/site/copyright` | `unclear` | sample | not built |

The `bids.aspx` row covers the open list, the all-bids list and each `?bidID=<id>`; the Document Center row
stands for each bid's documents. The capture's other rows are the same CivicPlus scripts and script finds as
`maple-grove-bids`.

### blaine-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.blainemn.gov/bids.aspx` | `unclear` | sample, capture | not built |
| GET    | `https://www.blainemn.gov/site/copyright` | `unclear` | sample | not built |

The `bids.aspx` row covers the open list, the all-bids list and each `?bidID=<id>`. The capture's other rows are
the same CivicPlus scripts and script finds as `maple-grove-bids`.

### st-cloud-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.ci.stcloud.mn.us/bids.aspx` | `unclear` | sample, capture | not built |
| GET    | `https://www.ci.stcloud.mn.us/755/Disclaimer---Accuracy-of-Information` | `unclear` | sample | not built |
| GET    | `https://www.ci.stcloud.mn.us/copyright` | `unclear` | docs | not built |

The `bids.aspx` row covers the open list, the all-bids list (by category, or flat with
`?CatID=All&txtSort=BidNumberDesc&showAllBids=on`) and each `?bidID=<id>`. The capture's other rows are the
same CivicPlus scripts and script finds as `maple-grove-bids`.

### eagan-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://cityofeagan.com/rfp` | `unclear` | sample, capture | not built |
| GET    | `https://cityofeagan.com/images/PublicWorks/Eng/<NN-NN>AdforBid.pdf` | `unclear` | sample | not built |
| GET    | `https://cityofeagan.com/privacy-policy` | `unclear` | docs | not built |

The capture's other rows are Joomla's `index.php` and analytics beacons. Open Public Works bids are on QuestCDN
(provider 7193), linked from the page and never fetched.

### burnsville-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.burnsvillemn.gov/501/Bids-and-RFPs` | `unclear` | sample, capture | not built |
| GET    | `https://www.burnsvillemn.gov/DocumentCenter/View/<id>/<slug>` | `unclear` | sample | not built |
| GET    | `https://www.burnsvillemn.gov/copyright` | `unclear` | docs | not built |

The capture's other rows are the same CivicPlus scripts and script finds as `maple-grove-bids`. Construction
bids are on QuestCDN (provider 7093), linked from the page and never fetched.

### eden-prairie-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.edenprairiemn.gov/city-government/departments/public-works/engineering/bid-requests` | `unclear` | capture | not built |

No bid listing exists: the page is one paragraph linking the city's QuestCDN plan room (provider 5167361, group
1081, catalogued under `questcdn`; never fetched). The site returns 403 (Akamai) to plain HTTP and was read in
a Playwright browser. The capture's rows are Google Translate and analytics beacons.

### coon-rapids-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.coonrapidsmn.gov/1150/Request-for-ProposalsQuotations` | `unclear` | sample, capture | not built |
| GET    | `https://www.coonrapidsmn.gov/DocumentCenter/View/<id>` | `unclear` | docs | not built |
| GET    | `https://www.coonrapidsmn.gov/rss.aspx` | `unclear` | docs | not built |
| GET    | `https://www.coonrapidsmn.gov/CivicAlerts.aspx` | `unclear` | docs | not built |
| GET    | `https://www.coonrapidsmn.gov/copyright` | `unclear` | docs | not built |
| GET    | `https://www.coonrapidsmn.gov/` | `unclear` | sample | not built |

The home page sample shows the live News Flash item markup that the empty RFP widget did not.

The RFP list is a server-rendered News Flash widget, empty on 2026-12-06. `/CivicAlerts.aspx` redirects to
`/m/newsflash`. The capture's other rows are the same CivicPlus scripts and script finds as
`maple-grove-bids`. Construction bids are on QuestCDN (group 7163), linked from the page and never fetched.

### apple-valley-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.applevalleymn.gov/bids.aspx` | `unclear` | sample, capture | not built |
| GET    | `https://www.applevalleymn.gov/bids.aspx?CatID=showStatus&txtSort=Category&showAllBids=on` | `unclear` | sample, capture | not built |
| GET    | `https://www.applevalleymn.gov/bids.aspx?bidID=<id>` | `unclear` | sample | not built |
| GET    | `https://www.applevalleymn.gov/copyright` | `unclear` | sample | not built |

The capture's other rows are the same CivicPlus scripts and script finds as `maple-grove-bids`. Plans and
online bidding are on QuestCDN, named by project number in each description and never fetched.

### edina-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.edinamn.gov/bids.aspx` | `unclear` | capture | not built |
| GET    | `https://www.edinamn.gov/DocumentCenter/View/<id>` | `unclear` | docs | not built |

No bid listing exists: in a Playwright browser `/bids.aspx` lands on the city's QuestCDN plan room (group 7223,
catalogued under `questcdn`). That one load was the redirect's doing; nothing from QuestCDN was saved. Plain HTTP
and headless Chrome get a Cloudflare challenge (403), which is the capture's two rows. RFPs appear only as
Document Center PDFs found by web search.

### minnetonka-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.minnetonkamn.gov/services/projects/bid-postings` | `unclear` | sample, capture | not built |
| GET    | `https://web.archive.org/cdx/search/cdx?url=minnetonkamn.gov/services/projects/bid-postings&output=json` | `unclear` | sample | not built |
| GET    | `https://www.minnetonkamn.gov/government/contact-us/privacy-policy` | `unclear` | docs | not built |

Akamai returns 403 to plain HTTP; the page was read in a Playwright browser. The capture's rows are a Granicus
font-size cookie call and an Akamai mPulse beacon. Open bids render server-side as accordion items. The Wayback
Machine row is how the item shape was seen while the live list was empty.

### st-louis-park-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.stlouisparkmn.gov/Government/Legal-Notices` | `unclear` | sample, capture | not built |
| GET    | `https://www.stlouisparkmn.gov/files/assets/main/v/<n>/administration/documents/legal-notices/<file>.pdf` | `unclear` | docs | not built |
| GET    | `https://www.stlouisparkmn.gov/Government/Departments-Divisions/Engineering/Bid-Notices` | `unclear` | docs | not built |
| GET    | `https://www.stlouisparkmn.gov/Government/Policies` | `unclear` | sample | not built |

Akamai returns 403 to plain HTTP for the page and the PDFs; both load in a Playwright browser. The capture's rows
are Google Analytics beacons. Specifications and bid tabulations are in the city's OneOffice/BidVAULT plan room
(`https://mn-ci-st-louis-park.app.rtvision.com/`), not evaluated and never fetched.

### mankato-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.mankatomn.gov/About-Mankato/Business/Bids-and-Requests-for-Proposals` | `unclear` | capture | not built |

No bid listing exists: the page holds one link to the city's QuestCDN plan room (group 7383, catalogued under
`questcdn`; never fetched) and an unfilled "INSERT BIDS TABLE" placeholder. Akamai returns 403 to plain HTTP;
headless Chrome and a Playwright browser get 200. The capture's other rows are analytics beacons, Google Maps
scripts and OpenCities script finds (`/api/v1/myarea/search` and others), none about bids.

### minneapolis-permits

| Method    | Path | Class | Evidence | Tool |
| --------- | ---- | ----- | -------- | ---- |
| GET, POST | `https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services/CCS_Permits/FeatureServer` | `open` | docs, capture | not built |
| GET, POST | `https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services/CCS_Permits/FeatureServer/0` | `open` | docs, capture | not built |
| GET       | `https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services/CCS_Permits/FeatureServer/0/query` | `open` | docs, sample | not built |
| POST      | `https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services/CCS_Permits/FeatureServer/layers` | `open` | capture | not built |
| GET       | `https://www.arcgis.com/sharing/rest/content/items/df4bfccbe60b42a6a93fb7bc1fd84cc0` | `open` | docs, capture | not built |
| GET       | `https://www.arcgis.com/sharing/rest/content/items/df4bfccbe60b42a6a93fb7bc1fd84cc0/data` | `open` | capture | not built |
| GET       | `https://www.arcgis.com/sharing/rest/content/items/df4bfccbe60b42a6a93fb7bc1fd84cc0/info/metadata/metadata.xml` | `open` | capture | not built |
| GET       | `https://opendata.arcgis.com/api/v3/datasets` | `open` | capture | not built |
| GET       | `https://opendata.minneapolismn.gov/api/search/v1/collections/dataset/items` | `open` | docs | not built |
| GET       | `https://opendata.minneapolismn.gov/datasets/cityoflakes::ccs-permits/about` | `open` | capture | not built |

Ingestion reads only `/0/query`. The capture's other rows are Hub page scripts, basemap styles and sprites.

### minneapolis-food-inspections

| Method    | Path | Class | Evidence | Tool |
| --------- | ---- | ----- | -------- | ---- |
| GET, POST | `https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services/Food_Inspections/FeatureServer` | `open` | docs, capture | not built |
| GET, POST | `https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services/Food_Inspections/FeatureServer/0` | `open` | docs, capture | not built |
| GET       | `https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services/Food_Inspections/FeatureServer/0/query` | `open` | docs, sample | not built |
| POST      | `https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services/Food_Inspections/FeatureServer/layers` | `open` | capture | not built |
| GET       | `https://www.arcgis.com/sharing/rest/content/items/4eea8bf452e34f8c9d9ac07c54c0b4ab` | `open` | docs, capture | not built |
| GET       | `https://www.arcgis.com/sharing/rest/content/items/4eea8bf452e34f8c9d9ac07c54c0b4ab/data` | `open` | capture | not built |
| GET       | `https://www.arcgis.com/sharing/rest/content/items/4eea8bf452e34f8c9d9ac07c54c0b4ab/groups` | `open` | capture | not built |
| GET       | `https://www.arcgis.com/sharing/rest/content/items/4eea8bf452e34f8c9d9ac07c54c0b4ab/relationships` | `open` | capture | not built |
| GET       | `https://www.arcgis.com/sharing/rest/content/items/4eea8bf452e34f8c9d9ac07c54c0b4ab/info/metadata/metadata.xml` | `open` | docs, capture | not built |
| GET       | `https://opendata.arcgis.com/api/v3/datasets` | `open` | docs, capture | not built |
| GET       | `https://opendata.arcgis.com/api/discussions/v2/settings/4eea8bf452e34f8c9d9ac07c54c0b4ab` | `open` | capture | not built |
| GET       | `https://opendata.minneapolismn.gov/datasets/cityoflakes::food-inspections/about` | `open` | capture | not built |

Ingestion reads only `/0/query`. The capture's other rows are Hub page scripts, Hub newsletter and event
APIs, basemap styles and sprites.

### hennepin-septic

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://gis.hennepin.us/naturalresources/` | `unclear` | capture | not built |
| GET    | `https://gis.hennepin.us/arcgis/rest/services/Maps/NATURALRESOURCES/MapServer` | `unclear` | capture | not built |
| GET    | `https://gis.hennepin.us/arcgis/rest/services/Maps/NATURALRESOURCES/MapServer/31/query` | `unclear` | sample | not built |
| GET    | `https://gis.hennepin.us/arcgis/rest/services/Maps/NATURALRESOURCES/MapServer/33` | `unclear` | sample | not built |
| GET    | `https://gis.hennepin.us/arcgis/rest/services/Maps/NATURALRESOURCES/MapServer/33/query` | `unclear` | sample | not built |
| GET    | `https://gis.hennepin.us/arcgis/rest/services/Maps/NATURALRESOURCES/MapServer/34/query` | `unclear` | sample | not built |
| GET    | `https://gis.hennepin.us/arcgis/rest/services/Maps/NATURALRESOURCES/MapServer/26` | `unclear` | capture | not built |
| GET    | `https://gis.hennepin.us/arcgis/rest/services/Maps/NATURALRESOURCES/MapServer/26/query` | `unclear` | capture | not built |
| GET    | `https://gis.hennepin.us/arcgis/rest/services/Maps/NATURALRESOURCES/MapServer/17/query` | `unclear` | capture | not built |
| GET    | `https://gis.hennepin.us/arcgis/rest/services/Maps/NATURALRESOURCES/MapServer/export` | `unclear` | capture | not built |
| GET    | `https://gis.hennepin.us/arcgis/rest/services/Maps/NATURALRESOURCES/MapServer/legend` | `unclear` | capture | not built |
| GET    | `https://gis.hennepin.us/arcgis/rest/services/Geoprocessing/NaturalResourcesPrint/GPServer/PrintResults` | `unclear` | capture | not built |

Ingestion reads only layers 31 and 33. The app's script also builds document links as
`https://gis.hennepin.us/septic_attachments/<DOC_NAME>`; the one tried returned 404, so it has no row. The
capture's other rows are basemap tiles and Esri services.

### scott-county-permits

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.scottcountymn.gov/1783/ePermit-Information` | `unclear` | docs | not built |
| GET    | `https://www.scottcountymn.gov/2183/Basic-Building-Permits` | `unclear` | docs | not built |
| GET    | `https://www.scottcountymn.gov/2216/Request-Data` | `unclear` | docs | not built |
| GET    | `https://gis.co.scott.mn.us/arcgis/rest/services` | `open` | docs | not built |

The page URLs come from the county's site search; each returned a Cloudflare 403. The GIS server has no
permit service.

### carver-county-permits

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.carvercountymn.gov/departments/public-services/land-management/building-permits` | `unclear` | docs | not built |

Akamai returns 403; no public permit search or report was found.

### washington-county-septic

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://washingtonseptic.onegov.rtvision.com/` | `login` | capture | not built |
| GET    | `https://washingtoncountymn.gov/618/Septic` | `open` | docs | not built |

The portal landing page makes no data requests; record search needs an account.

### dakota-county-permits

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.co.dakota.mn.us/Environment/WaterResources/SepticSystem` | `open` | docs | not built |

### anoka-county-inspections

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.anokacountymn.gov/1831/Food-Service-License` | `open` | docs | not built |

### anoka-hennepin-schools-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.ahschools.us/purchasing` | `unclear` | capture, sample | not built |
| GET    | `https://www.ahschools.us/services/purchasing/individual/~board/services-purchasing-request-for-bids/post/<slug>` | `unclear` | sample | not built |
| POST   | `https://www.ahschools.us/cdn-cgi/challenge-platform/h/g/fo/809952108:1796582123:npZ0ly0h9hQOuNHO96ijE5iTsV0xIJXn6qLKeWMy8nM/a65d8c8e79b64c96/CvUFimrvC_oBWLc4jugU--E6hi69cA9Zvc2N-ZU06cRrgsdcfOnjj5QdoEREd8DM4kP3paW1Xy0uzKJCmFRxVw8-HRt05liylgMmluTec9AQJGNRx4hhzxtm2DjWaU0r` | `unclear` | capture | not built |

Cloudflare challenges plain HTTP and headless Chrome; the sample is a Playwright snapshot of the list.

### mpls-schools-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://procurement.mpls.k12.mn.us/` | `unclear` | capture | not built |
| GET    | `https://www.mpschools.org/departments/finance/procurement` | `unclear` | sample | not built |
| GET    | `https://www.mpschools.org/departments/finance/procurement/~board/open-bids-and-proposals/post/<slug>` | `unclear` | capture, sample | not built |
| GET    | `https://www.mpschools.org/fs/resource-manager/view/<uuid>` | `unclear` | sample | not built |

Cloudflare challenges plain HTTP and headless Chrome on both hosts; the sample is a Playwright snapshot of
the list. The capture's other rows are Cloudflare challenge and analytics calls.

### spps-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://erfp.integratise.com/getall/agency_specific_open.asp?c=Saint%20Paul%20Public%20Schools%20ISD%20625` | `unclear` | capture, sample | not built |
| GET    | `https://erfp.integratise.com/getall/registration_initial_tmp.asp?c=<agency>&p=<number>&d=<closing date>&g=` | `unclear` | sample | not built |
| GET    | `https://www.spps.org/about/departments/business-financial-affairs/purchasing-services/opportunities/advertised-bids-and-rfps` | `unclear` | capture | not built |

The spps.org page is behind Cloudflare; the GetAll list it embeds answers plain HTTP. Row links open a
GetAll sign-up form.

### saint-paul-permits

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| POST   | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/search/search` | `unclear` | sample | not built |
| POST   | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/permits/permitdetail` | `unclear` | capture, sample | not built |
| POST   | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/entity/contacts/search/search` | `unclear` | capture, sample | not built |
| POST   | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/entity/inspections/search/search` | `unclear` | capture | not built |
| POST   | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/entity/permits/search/search` | `unclear` | capture | not built |
| POST   | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/entity/fees/search` | `unclear` | capture | not built |
| POST   | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/entity/fees/search/summary` | `unclear` | capture | not built |
| POST   | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/entity/summary/search/remainingfeestotoal` | `unclear` | capture | not built |
| POST   | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/entity/events/search` | `unclear` | capture | not built |
| POST   | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/entity/holds//search` | `unclear` | capture | not built |
| POST   | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/entity/submittals/search` | `unclear` | capture | not built |
| POST   | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/entity/submittals/itemreviews/search/items` | `unclear` | capture | not built |
| POST   | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/customfields/data/` | `unclear` | capture | not built |
| POST   | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/address/locationData` | `unclear` | capture | not built |
| GET    | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/entity/attachments/search/entityattachments/{caseId}/1/true` | `unclear` | capture | not built |
| GET    | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/entity/attachments/search/capFileTypes/{caseId}/1` | `unclear` | capture | not built |
| GET    | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/entity/conditions/isentityconditionsexist/{caseId}/1` | `unclear` | capture | not built |
| GET    | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/workflow/summary/activities/1/{caseId}` | `unclear` | capture | not built |
| GET    | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/workflow/summary/donut/1/{caseId}` | `unclear` | capture | not built |
| GET    | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/workflow/summary/actionPermission/1/{caseId}` | `unclear` | capture | not built |
| GET    | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/permits/setup/{permitTypeId}` | `unclear` | capture | not built |
| GET    | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/permits/setup/contact/{typeWorkclassId}/{workclassId}` | `unclear` | capture | not built |
| GET    | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/ereviews/project/{caseId}/1` | `unclear` | capture | not built |
| GET    | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/ereviews/setup` | `unclear` | capture | not built |
| GET    | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/inspections/settings` | `unclear` | capture | not built |
| GET    | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/entity/common/setup/sort` | `unclear` | capture | not built |
| GET    | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/search/criteria` | `unclear` | sample | not built |
| GET    | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/Home/GetTenants` | `unclear` | capture | not built |

The search call was replayed and saved as a sample; the capture holds a permit detail page's calls (the
earlier search page's calls were not kept). The capture's other rows are page setup, settings and analytics.
Ingestion uses search, permitdetail and contacts.

### shakopee-permits

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| POST   | `https://shakopeemn-energovpub.tylerhost.net/apps/selfservice/api/energov/search/search` | `unclear` | sample | not built |
| POST   | `https://shakopeemn-energovpub.tylerhost.net/apps/selfservice/api/energov/permits/permitdetail` | `unclear` | sample | not built |
| POST   | `https://shakopeemn-energovpub.tylerhost.net/apps/selfservice/api/energov/entity/contacts/search/search` | `unclear` | sample | not built |
| GET    | `https://shakopeemn-energovpub.tylerhost.net/apps/selfservice/api/energov/search/criteria` | `unclear` | capture | not built |
| GET    | `https://shakopeemn-energovpub.tylerhost.net/apps/selfservice/api/Home/GetTenants` | `unclear` | capture, sample | not built |

The capture is the search page's load (status lists, search setup, menus, analytics). Search, permitdetail and
contacts were called with the `saint-paul-permits` bodies and this tenant's headers and saved as samples; the
other EnerGov detail calls are the same as Saint Paul's.

### maplewood-permits

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://aca-prod.accela.com/maplewood/Default.aspx` | `unclear` | docs | not built |
| GET    | `https://aca-prod.accela.com/maplewood/Cap/CapHome.aspx?module=Building&TabName=Building` | `unclear` | capture | not built |
| POST   | `https://aca-prod.accela.com/maplewood/Cap/CapHome.aspx?module=Building&TabName=Building` | `unclear` | capture, sample | not built |
| GET    | `https://aca-prod.accela.com/MAPLEWOOD/Cap/CapDetail.aspx?Module=Building&TabName=Building&capID1=<>&capID2=<>&capID3=<>&agencyCode=MAPLEWOOD` | `unclear` | sample | not built |
| GET    | `https://aca-prod.accela.com/MAPLEWOOD/Export2CSV.ashx?flag=256` | `unclear` | sample | not built |

The POST row covers the search, paging and the CSV export postbacks. The export is served after the export
postback, in the same session; it has the grid's columns but no detail link, so ingestion pages the grid
instead. Ingestion uses the search page, its POST and the detail page. The Licenses, Planning and Fire modules
were not evaluated.

### maplewood-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://maplewoodmn.gov/bids.aspx` | `unclear` | sample | not built |
| GET    | `https://maplewoodmn.gov/Bids.aspx?CatID=showStatus&txtSort=Date&showAllBids=on&Status=open` | `unclear` | capture, sample | not built |

Skipped: both views say "There are no open bid postings at this time." on 2026-12-06, closed, awarded and
cancelled included. The capture's other rows are CivicPlus scripts. Construction bids go through QuestCDN.

### richfield-permits

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www5.citizenserve.com/Portal/?installationid=420` | `unclear` | capture | not built |
| GET    | `https://www5.citizenserve.com/Portal/PortalController?Action=showSearchPage&ctzPagePrefix=Portal_&installationID=420` | `unclear` | sample | not built |
| GET    | `https://www4.citizenserve.com/Portal/default.html?installationID=420` | `unclear` | docs | not built |

Needs-human: every page answers first with a reCAPTCHA v3 gate (`portal_public_page`). Playwright passed it and
was sent to the www4 host, which timed out on 2026-12-06.

### richfield-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.richfieldmn.gov/773/Projects-for-Bid` | `no` | docs | not built |
| GET    | `https://www.richfieldmn.gov/Bids.aspx?CatID=showStatus&txtSort=Date&showAllBids=on&Status=open` | `unclear` | docs | not built |

Skipped: `/773` redirects to a QuestCDN page (terms forbid bots); the CivicPlus bid list is empty.

### cottage-grove-permits

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| POST   | `https://eplcss.cottagegrovemn.gov/energov_prod/selfservice/api/energov/search/search` | `unclear` | capture, sample | not built |
| POST   | `https://eplcss.cottagegrovemn.gov/energov_prod/selfservice/api/energov/permits/permitdetail` | `unclear` | sample | not built |
| POST   | `https://eplcss.cottagegrovemn.gov/energov_prod/selfservice/api/energov/entity/contacts/search/search` | `unclear` | sample | not built |
| GET    | `https://eplcss.cottagegrovemn.gov/energov_prod/selfservice/api/energov/search/criteria` | `unclear` | capture | not built |
| GET    | `https://eplcss.cottagegrovemn.gov/energov_prod/selfservice/api/Home/GetTenants` | `unclear` | capture, sample | not built |
| GET    | `https://www.cottagegrovemn.gov/787/Permit-History` | `unclear` | sample | not built |

The public search holds history only: 71,976 permits, but 55 applied for since 2023-01-01 and 1 since
2024-01-01. The Permit History page says to email the Building Division for permit history. The capture's
other rows are page setup, status lists, settings and analytics.

### cottage-grove-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.cottagegrovemn.gov/bids.aspx` | `unclear` | capture, sample | not built |
| GET    | `https://www.cottagegrovemn.gov/bids.aspx?CatID=showStatus&txtSort=Date&showAllBids=on` | `unclear` | sample | not built |
| GET    | `https://www.cottagegrovemn.gov/bids.aspx?bidID=<id>` | `unclear` | docs | not built |

Skipped: no open postings on 2026-12-06; the closed view lists 2 RFPs that closed in 2023. Construction bids
go through QuestCDN. The capture's other rows are CivicPlus scripts.

### roseville-permits

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://aca-prod.accela.com/ROSEVILLE_MN/Default.aspx` | `unclear` | docs | not built |
| GET    | `https://aca-prod.accela.com/ROSEVILLE_MN/Cap/CapHome.aspx?module=Building&TabName=Building` | `unclear` | capture | not built |
| POST   | `https://aca-prod.accela.com/ROSEVILLE_MN/Cap/CapHome.aspx?module=Building&TabName=Building` | `unclear` | capture, sample | not built |
| GET    | `https://aca-prod.accela.com/ROSEVILLE_MN/Cap/CapDetail.aspx?Module=Building&TabName=Building&capID1=<>&capID2=<>&capID3=<>&agencyCode=ROSEVILLE_MN` | `unclear` | sample | not built |

The POST row covers the search, paging and the CSV export postbacks. The Enforcement, Fire, Planning and
Licenses modules were not evaluated.

### roseville-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.cityofroseville.com/890/Bids-RFPs-RFQs` | `unclear` | capture, sample | not built |
| GET    | `https://www.cityofroseville.com/<page id>/<title>` | `unclear` | sample | not built |
| GET    | `https://www.cityofroseville.com/2950/Construction-Bidding` | `unclear` | sample | not built |

Skipped: four free-text request pages, no list or status. Engineering bids are on ConneX MN (`connex`). The
CivicPlus Bids module (`/bids.aspx`) returns 404. The capture's other rows are CivicPlus scripts.

### shakopee-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://shakopeemn.gov/business_development/rfps_bids.php` | `unclear` | capture, sample | not built |
| GET    | `https://shakopeemn.gov/bid_detail_T5_R<id>.php` | `unclear` | sample | not built |

The capture's other rows are Revize CMS scripts. Bid documents are PDFs under
`https://shakopeemn.gov/Documents/Business And Development/RFPs Bids/`; construction plans are on QuestCDN.

### saint-paul-permits-open-data

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://services1.arcgis.com/9meaaHE3uiba0zr8/arcgis/rest/services/Approved_Building_Permits/FeatureServer/0/query` | `open` | docs, sample | not built |
| GET    | `https://services1.arcgis.com/9meaaHE3uiba0zr8/arcgis/rest/services/Approved_Building_Permits/FeatureServer/0` | `open` | docs | not built |
| GET    | `https://services1.arcgis.com/9meaaHE3uiba0zr8/arcgis/rest/services/Building_Permits_/FeatureServer/0/query` | `open` | docs | not built |
| GET    | `https://services1.arcgis.com/9meaaHE3uiba0zr8/arcgis/rest/services/Permit_Tppe_Demolition_Permit/FeatureServer/0/query` | `open` | docs | not built |
| GET    | `https://information.stpaul.gov/api/search/v1/collections/dataset/items` | `open` | docs | not built |
| GET    | `https://www.arcgis.com/sharing/rest/content/items/85d285812604427c9270ea44842081d0` | `open` | docs | not built |

The three services are views of one layer, frozen at 2025-07-01.

### rochester-permits

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| POST   | `https://lf.rochestermn.gov/WebLink/FolderListingService.aspx/GetFolderListing2` | `unclear` | capture, sample | not built |
| GET    | `https://lf.rochestermn.gov/WebLink/ElectronicFile.aspx` | `unclear` | sample | not built |
| GET    | `https://lf.rochestermn.gov/WebLink/Browse.aspx` | `unclear` | capture | not built |
| GET    | `https://lf.rochestermn.gov/WebLink/DocView.aspx` | `unclear` | docs | not built |
| POST   | `https://lf.rochestermn.gov/WebLink/FolderListingService.aspx/GetOpenSettings` | `unclear` | capture | not built |
| POST   | `https://lf.rochestermn.gov/WebLink/FolderListingService.aspx/GetBreadCrumbs` | `unclear` | capture | not built |
| POST   | `https://lf.rochestermn.gov/WebLink/FolderListingService.aspx/CacheTagInfo` | `unclear` | capture | not built |
| POST   | `https://lf.rochestermn.gov/WebLink/FolderListingService.aspx/GetColumnInfo` | `unclear` | capture | not built |
| POST   | `https://lf.rochestermn.gov/WebLink/FolderListingService.aspx/GetMetaData` | `unclear` | capture | not built |
| POST   | `https://lf.rochestermn.gov/WebLink/JavascriptStrings.aspx/GetAllStrings` | `unclear` | capture | not built |
| POST   | `https://lf.rochestermn.gov/WebLink/SharedService.aspx/SetTimeZoneOffset` | `unclear` | capture | not built |
| GET    | `https://www.rochestermn.gov/council-administration/plans-reports-studies/building-permit-reports-archive/` | `unclear` | docs | not built |
| GET, POST | `https://aca-prod.accela.com/ROCHESTER/Cap/CapHome.aspx` | `unclear` | capture, sample | not built |
| GET    | `https://aca-prod.accela.com/ROCHESTER/WebService/AnnouncementService.asmx/GetAnnouncementOfSession` | `unclear` | capture | not built |
| GET    | `https://aca-prod.accela.com/ROCHESTER/header.html` | `unclear` | capture | not built |
| GET    | `https://aca-prod.accela.com/ROCHESTER/footer.html` | `unclear` | capture | not built |

Ingestion lists folders with GetFolderListing2 and downloads each monthly Detail Report Spreadsheet with
ElectronicFile.aspx (`docid`, `dbid=0`, `repo=ROCHESTER`). The CapHome POST is the WebForms search and its
CSV export (status only). The capture also holds a Datadog analytics beacon, not listed.

### duluth-permits

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| POST   | `https://eplace.duluthmn.gov/energov_prod/selfservice/api/energov/search/search` | `unclear` | sample | not built |
| GET    | `https://eplace.duluthmn.gov/energov_prod/selfservice/api/energov/search/criteria` | `unclear` | capture | not built |
| GET    | `https://eplace.duluthmn.gov/energov_prod/selfservice/api/Home/GetTenants` | `unclear` | capture | not built |
| GET    | `https://eplace.duluthmn.gov/energov_prod/selfservice/api/energov/inspections/search/setup` | `unclear` | capture | not built |
| GET    | `https://eplace.duluthmn.gov/energov_prod/selfservice/api/energov/codecases/search/setup` | `unclear` | capture | not built |
| GET    | `https://eplace.duluthmn.gov/arcgis/search/address` | `unclear` | capture | not built |
| GET    | `https://eplace.duluthmn.gov/arcgis/search/parcel` | `unclear` | capture | not built |
| GET    | `https://duluthmn.gov/eplace` | `unclear` | capture | not built |

Commercial use needs the city's written permission (`docs/access-options.md`). The permitdetail and contacts
calls are the same as `saint-paul-permits`; `captures/duluth-permits/endpoints.json` holds the other 99
endpoints (page setup, settings, script finds).

### bloomington-permits

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.bloomingtonmn.gov/bldg/permit-status-inspection-results-and-monthly-building-reports` | `unclear` | capture | not built |
| GET    | `https://www.bloomingtonmn.gov/sites/default/files/2026-12/Building-Permits-Issued-November-2026.xlsx` | `unclear` | sample | not built |
| GET    | `https://www.bloomingtonmn.gov/robots.txt` | `unclear` | docs | not built |
| GET    | `https://permits.bloomingtonmn.gov/prodportal/Permit/Locator` | `unclear` | capture | not built |
| GET    | `https://permits.bloomingtonmn.gov/prodportal/Property` | `unclear` | docs | not built |
| GET    | `https://permits.bloomingtonmn.gov/prodportal/Planning/Locator` | `unclear` | docs | not built |

Each month's xlsx has its own path under `/sites/default/files/<upload YYYY-MM>/`; read the links from the
reports page. The CityView portal pages show a CAPTCHA first and are not used. The page capture's other
endpoints (analytics, accessibility widget, Drupal asset APIs from script finds) are in
`captures/bloomington-permits/endpoints.json`.

### brooklyn-park-permits

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.brooklynpark.org/wp-json/wp/v2/pages?slug=building-permit-reports` | `unclear` | docs | not built |
| GET    | `https://www.brooklynpark.org/building-permits-and-inspections/building-permit-reports/` | `unclear` | docs | not built |
| GET    | `https://www.brooklynpark.org/wp-content/uploads/2026/12/November-2026-PermitValuationReport-2026-12-02T141316.406.pdf` | `unclear` | sample | not built |
| GET    | `https://www.brooklynpark.org/wp-content/uploads/2026/12/November-2026-PermitEventReport-100.pdf` | `unclear` | sample | not built |
| GET    | `https://www.brooklynpark.org/terms-of-use/` | `unclear` | docs | not built |
| GET    | `https://www.brooklynpark.org/robots.txt` | `unclear` | docs | not built |
| GET    | `https://nwesuite.brooklynpark.org/esuite.permits/` | `unclear` | capture | not built |
| GET    | `https://nwesuite.brooklynpark.org/eSuite.Permits/AdvancedSearchPage/AdvancedSearch.aspx` | `unclear` | capture | not built |

Each month's PDFs have their own path under `/wp-content/uploads/<YYYY>/<MM>/`; read the links from the
reports page. `captures/brooklyn-park-permits/endpoints.json` holds the eSuite page's other requests.

### bsa-online

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://bsaonline.com/Home/MunicipalityHome?uid=2691` | `blocked-terms` | docs | not built |
| GET    | `https://bsaonline.com/CD_PermitAjaxApplication/ApplyForPermit?uid=3100` | `blocked-terms` | docs | not built |
| GET    | `https://bsaonline.com/SiteSearch/BuildingDepartmentRecordSearch` | `blocked-terms` | docs | not built |
| GET    | `https://bsaonline.com/SiteSearch/AdvancedRecordSearch` | `blocked-terms` | docs | not built |
| GET    | `https://bsaonline.com/SiteSearch/SpecialAssessmentRecordSearch` | `blocked-terms` | docs | not built |
| GET    | `https://bsaonline.com/TermsOfUse/BsaoTermsOfUse` | `blocked-terms` | docs | not built |

The terms ban bots and commercial use without BS&A's written consent; the legal routes are in
`docs/access-options.md`.

### logis-epermits

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://epermits.logis.org/search.aspx?city=mg` | `unclear` | capture | not built |
| POST   | `https://epermits.logis.org/search.aspx?city=mg` | `unclear` | sample | not built |
| GET    | `https://epermits.logis.org/default.aspx` | `unclear` | capture | not built |
| GET    | `https://epermits.logis.org/home.aspx?city=mg` | `unclear` | docs | not built |
| GET    | `https://epermits.logis.org/privacy.aspx?city=mg` | `unclear` | docs | not built |
| GET    | `https://epermits.logis.org/robots.txt` | `unclear` | docs | not built |

The POST is both the search and the Export to Excel postback; `city=<code>` picks one of 15 member cities
(codes in `docs/sources/logis-epermits.md`).

### woodbury-permits

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.woodburymn.gov/1346/Building-Permits-Inspections` | `unclear` | docs | not built |

Cloudflare blocks MNdex on this page; the permit portal behind it is not identified
(`docs/sources/woodbury-permits.md`).

### lakeville-permits

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.lakevillemn.gov/Archive.aspx?AMID=73` | `unclear` | capture | not built |
| GET    | `https://www.lakevillemn.gov/Archive.aspx?ADID=2067` | `unclear` | docs | not built |
| GET    | `https://www.lakevillemn.gov/robots.txt` | `unclear` | docs | not built |

`AMID=73` lists the monthly reports; `ADID=<n>` returns one PDF of totals by permit type (skipped: no
per-permit records).

### blaine-permits

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://blaine.ims16.com/ims/Account/Anonymous?returnUrl=%2Fims` | `unclear` | sample | not built |
| GET    | `https://blaine.ims16.com/ims/Find3?cat=Permits` | `unclear` | sample | not built |
| POST   | `https://blaine.ims16.com/ims/Find3?cat=Permits` | `unclear` | sample | not built |
| GET    | `https://blaine.ims16.com/ims/Find3/Results?cat=Permits` | `unclear` | sample | not built |
| POST   | `https://blaine.ims16.com/ims/Find3/Find3Export?cat=Permits` | `unclear` | sample | not built |
| GET    | `https://blaine.ims16.com/ims/SearchExport.csv?cat=Permits` | `unclear` | sample | not built |
| GET    | `https://blaine.ims16.com/ims/Base/Details?EncrID=714231809` | `unclear` | sample | not built |
| GET    | `https://blaine.ims16.com/ims/Reports?cat=Permits` | `unclear` | docs | not built |
| POST   | `https://blaine.ims16.com/ims/xActionRules/GetRules` | `unclear` | capture | not built |
| POST   | `https://blaine.ims16.com/ims/xLinks/GetLinks` | `unclear` | capture | not built |

`Find3` and `Reports` take `cat=Permits`, `Approvals`, `Licenses`, `Locations` or `Pros`; the export URL
carries the guest's `CurrentUserId` (`docs/sources/blaine-permits.md`).

### st-cloud-permits

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.ci.stcloud.mn.us/812/Building-Permit-Reports` | `unclear` | capture | not built |
| GET    | `https://ci.stcloud.mn.us/DocumentCenter/View/33323/November-2026` | `unclear` | sample | not built |
| GET    | `https://aca-prod.accela.com/scmn/Cap/CapHome.aspx?module=Building&TabName=Building` | `unclear` | docs | not built |
| POST   | `https://aca-prod.accela.com/scmn/Cap/CapHome.aspx?module=Building&TabName=Building` | `unclear` | docs | not built |
| GET    | `https://aca-prod.accela.com/scmn/APO/APOLookup.aspx?TabName=Home` | `unclear` | docs | not built |
| GET    | `https://aca-prod.accela.com/scmn/GeneralProperty/PropertyLookUp.aspx?isLicensee=Y&TabName=Home` | `unclear` | docs | not built |

One Document Center PDF per month (`/DocumentCenter/View/<id>/<Month-YYYY>`); the Accela postback works as
for `rochester-permits` (`docs/sources/st-cloud-permits.md`).

### eagan-permits

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://eagan.onlama.com/` | `unclear` | docs | not built |
| GET    | `https://eagan.onlama.com/Dashboard.aspx` | `unclear` | docs | not built |
| GET    | `https://eagan.onlama.com/AdvancedSearch.aspx` | `unclear` | docs | not built |
| GET    | `https://eagan.onlama.com/robots.txt` | `unclear` | docs | not built |

A Cloudflare challenge blocks MNdex past the home page (`docs/sources/eagan-permits.md`).

### burnsville-permits

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.burnsvillemn.gov/1549/Permit-Reports` | `unclear` | docs | not built |
| GET    | `https://www.burnsvillemn.gov/DocumentCenter/View/35309/November-2026-Commercial-Building-Report` | `unclear` | sample | not built |
| GET    | `https://burnsvillemn.gov/DocumentCenter/View/25814` | `unclear` | docs | not built |
| GET    | `https://burnsvillemn.portal.opengov.com/search` | `unclear` | capture | not built |
| GET    | `https://api-east.viewpointcloud.com/v2/burnsvillemn/general_settings/1` | `unclear` | capture | not built |

One Document Center PDF per month; the OpenGov search sits behind Cloudflare Turnstile
(`docs/sources/burnsville-permits.md`).

### mankato-permits

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.mankatomn.gov/Residents/Permit-and-License-Applications/Building-Inspections` | `unclear` | capture | not built |
| GET    | `https://www.mankatomn.gov/Residents/Permit-and-License-Applications/Building-Inspections?FH_0=Folder_<guid>` | `unclear` | capture | not built |
| POST   | `https://www.mankatomn.gov/ocapi/getdoc/folderlist` | `unclear` | capture | not built |
| GET    | `https://www.mankatomn.gov/files/181d0358-6c77-4e97-8a94-ff87b505def4/Permit-Report-November-2026.pdf` | `unclear` | sample | not built |
| GET    | `https://www.mankatomn.gov/robots.txt` | `unclear` | docs | not built |

Akamai returns 403 to plain HTTP; a browser reads all of these (`docs/sources/mankato-permits.md`).

### state-register

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.revisor.mn.gov/state_register/` | `unclear` | docs | not built |
| GET    | `https://www.revisor.mn.gov/state_register/51/` | `unclear` | sample | not built |
| GET    | `https://www.revisor.mn.gov/state_register/51/22/` | `unclear` | sample | not built |
| GET    | `https://www.revisor.mn.gov/state_register/40/pdf/` | `unclear` | docs | not built |
| GET    | `https://www.revisor.mn.gov/robots.txt` | `unclear` | docs | not built |
| GET    | `https://mn.gov/admin/assets/SR51_22_tcm36-776013.pdf` | `unclear` | sample | not built |
| GET    | `https://mn.gov/admin/bookstore/register.jsp` | `unclear` | capture | not built |
| GET    | `https://mn.gov/admin/rest/html/State%20Register?id=36-11810&detailPage=/admin/bookstore/register.jsp` | `unclear` | docs | not built |
| GET    | `https://mn.gov/admin/rest/rss/State%20Register?id=36-11757&detailPage=/admin/bookstore/register.jsp` | `unclear` | docs | not built |
| GET    | `https://validate.perfdrive.com/d5bd5333eafe8b0ccd6023ba818d1aa6/` | `unclear` | capture | not built |
| POST   | `https://cas.avalon.perfdrive.com/jsdata` | `unclear` | capture | not built |
| GET    | `https://mn.gov/robots.txt` | `unclear` | docs | not built |

The three `mn.gov/admin/bookstore` and `/admin/rest` URLs redirect to the ShieldSquare check
(`validate.perfdrive.com`); ingestion uses the Revisor pages and the `/admin/assets/` PDFs
(`docs/sources/state-register.md`).

### public-notice-mn

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET, POST | `https://www.mnpublicnotice.com/default.aspx` | `blocked-terms` | docs | not built |
| GET    | `https://www.mnpublicnotice.com/Search.aspx` | `blocked-terms` | docs | not built |
| GET    | `https://www.mnpublicnotice.com/Details.aspx` | `blocked-terms` | docs | not built |
| GET    | `https://www.mnpublicnotice.com/Archive/ArchiveSearch.aspx` | `blocked-terms` | docs | not built |
| GET    | `https://www.mnpublicnotice.com/authenticate.aspx` | `login` | docs | not built |
| GET    | `https://www.mnpublicnotice.com/Terms-of-Use.aspx` | `blocked-terms` | docs | not built |
| GET    | `https://www.mnpublicnotice.com/robots.txt` | `blocked-terms` | docs | not built |

The terms forbid storing the content in any database or cache; only robots.txt, the home page and the terms
were fetched (`docs/sources/public-notice-mn.md`).

### mndot-lettings

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET, POST | `https://transport.dot.state.mn.us/PostLetting/Abstract.aspx` | `unclear` | capture, sample | not built |
| GET    | `https://transport.dot.state.mn.us/PostLetting/abstractCSV.aspx?ContractId=260124` | `unclear` | sample | not built |
| GET, POST | `https://transport.dot.state.mn.us/PreLetting/advertisement.aspx` | `unclear` | docs | not built |
| GET    | `https://transport.dot.state.mn.us/PostLetting/ItemsUsedForPastProjects.aspx` | `unclear` | docs | not built |
| GET    | `https://transport.dot.state.mn.us/Reference/refVendor.aspx` | `unclear` | docs | not built |
| GET    | `https://transport.dot.state.mn.us/Reference/refProjectId.aspx` | `unclear` | docs | not built |
| GET    | `https://transport.dot.state.mn.us/Reference/refItem.aspx` | `unclear` | docs | not built |
| GET    | `https://www.dot.state.mn.us/bidlet/index.html` | `unclear` | docs | not built |
| GET    | `https://www.dot.state.mn.us/bidlet/advertisements.html` | `unclear` | docs | not built |
| GET    | `https://www.dot.state.mn.us/bidlet/postletting.html` | `unclear` | capture | not built |
| GET    | `https://www.dot.state.mn.us/bidlet/abstract.html` | `unclear` | docs | not built |
| GET    | `https://www.dot.state.mn.us/bidlet/abstract-emergency.html` | `unclear` | docs | not built |
| GET    | `https://www.dot.state.mn.us/bidlet/letdate.html` | `unclear` | docs | not built |
| GET    | `https://edocs-public.dot.state.mn.us/edocs_public/DMResultSet/Urlsearch?columns=docnumber,docname&folderid=36618412` | `unclear` | docs | not built |
| GET    | `https://edocs-public.dot.state.mn.us/edocs_public/DMResultSet/UrlSearch?folderid=30998156&columns=DOCNUMBER,DOCNAME,WORKORD_NO,SP_NO_MULTI` | `unclear` | docs | not built |
| GET    | `https://edocs-public.dot.state.mn.us/edocs_public/DMResultSet/download?docId=30785965` | `unclear` | docs | not built |
| GET    | `https://edocs-public.dot.state.mn.us/edocs_public/DMResultSet/download?docId=38929156` | `unclear` | docs | not built |
| GET    | `https://www.dot.state.mn.us/robots.txt` | `unclear` | docs | not built |

The other URLs in `captures/mndot-lettings/endpoints.json` (Google Analytics, Google Translate, mn.gov
pages named in page scripts) are site furniture, not data.

### moorhead-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.moorheadmn.gov/business-development/bids-and-procurement/` | `open` | capture, sample | not built |
| GET    | `https://www.moorheadmn.gov/business-development/construction-projects/bidrfqrfp-documents-results/` | `open` | capture | not built |
| GET    | `https://www.moorheadmn.gov/news/rfp-professional-services/` | `open` | docs | not built |
| GET    | `https://www.moorheadmn.gov/news/posts/rfp-snow-removal-services/` | `open` | sample | not built |
| GET    | `https://www.moorheadmn.gov/media/vuvb5xu4/2026-rfp-snow-removal-services.pdf` | `open` | docs | not built |
| GET    | `https://www.moorheadmn.gov/government/city-administration/website-copyright-and-licensing/` | `open` | docs | not built |
| GET    | `https://www.moorheadmn.gov/robots.txt` | `open` | docs | not built |

The RFP post row is the 2026-08-09 Wayback copy; the live post is gone. The other `/news/rfp-<department>/`
feeds have the same shape (`docs/sources/moorhead-bids.md`). The other URLs in
`captures/moorhead-bids/endpoints.json` (Google Analytics, Google site search, oEmbed and YouTube URLs from
page scripts) are site furniture, not data.

### moorhead-permits

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.moorheadmn.gov/news/building-and-housing/` | `open` | capture | not built |
| GET    | `https://www.moorheadmn.gov/news/posts/october-2026-building-housing-update/` | `open` | capture | not built |
| GET    | `https://media-001-us.cdn.govstack.com/moorheadmn-003-us/media/5fhmhvdj/october-new-homes-2026.pdf` | `open` | sample | not built |
| GET    | `https://media-001-us.cdn.govstack.com/moorheadmn-003-us/media/hcjpmatv/october-bpv-2026.pdf` | `open` | sample | not built |
| GET    | `https://www.moorheadmn.gov/property-services/building-and-home-improvement/building-permits/` | `open` | docs | not built |
| GET    | `https://www.moorheadmn.gov/property-services/building-and-home-improvement/permit-history/` | `open` | docs | not built |
| GET, POST | `https://www.moorheadproperty.org/Disc.aspx` | `unclear` | docs | not built |

moorheadproperty.org gates per-property permit history behind a disclaimer that must be accepted; only the
disclaimer page was fetched (`docs/sources/moorhead-permits.md`). The other URLs in
`captures/moorhead-permits/endpoints.json` are site furniture, not data.

### metro-council-bids

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://metrocouncil.org/About-Us/What-We-Do/DoingBusiness/Contracting-Opportunities.aspx` | `unclear` | capture, sample | not built |
| GET    | `https://metrocouncil.org/getdoc/754a6da1-3a63-4c60-a586-ae149e4087df/Number.aspx` | `unclear` | sample | not built |
| GET    | `https://metrocouncil.org/About-Us/What-We-Do/DoingBusiness/Contracts-Procurement.aspx` | `unclear` | docs | not built |
| GET    | `https://metrocouncil.org/About-Us/What-We-Do/DoingBusiness/Forecasted-Contracts.aspx` | `unclear` | docs | not built |
| GET    | `https://metrocouncil.org/About-Us/What-We-Do/DoingBusiness/Council-Invoice-Payments.aspx` | `unclear` | docs | not built |
| GET    | `https://metrocouncil.org/Terms-Conditions.aspx` | `unclear` | docs | not built |
| GET    | `https://metrocouncil.org/robots.txt` | `unclear` | docs | not built |

Cloudflare answers plain HTTP with 403 on every row but robots.txt; a browser passes. The other URLs in
`captures/metro-council-bids/endpoints.json` (`/API/GlobalNav*.ashx` menu JSON, Cloudflare challenge and RUM,
Kentico web analytics, Clarity, Google Analytics, page links mined from scripts) are site furniture, not data.

### sos-business-data

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.sos.mn.gov/business-liens/business-liens-data/business-data-available` | `blocked-terms` | sample | not built |
| GET    | `https://www.sos.mn.gov/media/5125/business-bulk-la.pdf` | `paid` | sample | not built |
| GET    | `https://www.sos.mn.gov/media/5124/bulkrequestcorp_commercialusers.pdf` | `paid` | sample | not built |
| GET    | `https://www.sos.mn.gov/media/d3skshdo/business-bulk-order-implementation-guide-and-record-layout.pdf` | `paid` | docs | not built |
| GET    | `https://www.sos.mn.gov/media/3973/acitvebusinessdataorderrequest.pdf` | `paid` | docs | not built |
| GET    | `https://www.sos.mn.gov/business-liens/business-liens-data/new-business-filings-2026/` | `blocked-terms` | docs | not built |
| GET    | `https://www.sos.mn.gov/business-liens/business-liens-data/minnesota-business-snapshot-data/` | `blocked-terms` | docs | not built |
| GET    | `https://www.sos.mn.gov/business-liens/business-liens-data/snapshot-reports/` | `blocked-terms` | docs | not built |
| GET    | `https://mblsportal.sos.mn.gov/Business/Search` | `blocked-terms` | docs | not built |

The site terms forbid scraping, so nothing here is fetched again. The bulk and active business files are paid
orders delivered to an MBLS account. The first three rows were fetched once, before the terms were read; after that,
sos.mn.gov answered with a Radware bot challenge (`validate.perfdrive.com`).

### mmb-transparency

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://transparency.systems.state.mn.us/analytics/TransPortalPublicEntry` | `unclear` | sample, capture | not built |
| GET    | `https://transparency.systems.state.mn.us/analytics/saw.dll?Go` | `unclear` | sample | not built |
| GET    | `https://transparency.systems.state.mn.us/analytics/saw.dll?loadViewMenuModel` | `unclear` | capture | not built |
| POST   | `https://transparency.systems.state.mn.us/analytics/saw.dll?ReloadDashboard`, `https://transparency.systems.state.mn.us/analytics/saw.dll?DownloadStatus`, `https://transparency.systems.state.mn.us/analytics/saw.dll?getDeploymentProfile` | `unclear` | capture | not built |
| POST   | `https://transparency.systems.state.mn.us/c99a4269-161c-4242-a3f0-28d44fa6ce24` | `unclear` | capture | not built |
| GET    | `https://mn.gov/mmb/transparency-mn/contracts-grants.jsp` | `unclear` | sample | not built |
| GET    | `https://transparency.systems.state.mn.us/robots.txt` | `unclear` | sample | not built |

`TransPortalPublicEntry` (with `Dashboard&PortalPath=/shared/Citizens Portal/_portal/<Contracts|Grants|Purchase
Orders|Payments>`) signs in the guest user; `saw.dll?Go&Path=<analysis>&Format=csv` returns an analysis as CSV over
plain HTTP with a browser-like user agent. `Action=Navigate&P0=1&P1=eq&P2=<column>&P3="<value>"` filters an
analysis on its prompted column: `Payments 5.2 - by Payee` by `"Budget Calendar"."Budget Period"` (one budget year).
The contracts report filters on a page variable instead, which a Go URL cannot set. The POST to the GUID path is the ShieldSquare bot script's beacon, and
the `saw.dll/.../*.xml` files are Oracle BI interface resources, not data.

### mn-licensing-boards

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://mn.gov/aelslagid/roster.html`, `https://mn.gov/aelslagid/license-lookup/` | `unclear` | docs | not built |
| GET    | `https://mn.gov/boards/social-work/public/verifyalicense.jsp` | `unclear` | docs | not built |
| GET    | `https://mbn.hlb.state.mn.us/` | `unclear` | docs | not built |
| GET    | `https://mn.gov/boards/nursing/public/discipline` | `unclear` | docs | not built |
| GET    | `https://mn.gov/boards/medical-practice/consumers/data` | `paid` | docs | not built |
| GET    | `https://mn.gov/boards/nursing/about-us/general-information/lists-data-requests.jsp` | `paid` | docs | not built |

Every row answered `pnpm capture` with a ShieldSquare hCaptcha challenge (`validate.perfdrive.com`), so nothing was
read; the licensee lists are paid orders.

### commerce-licenses

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.sircon.com/ComplianceExpress/Inquiry/consumerInquiry.do` | `blocked-terms` | docs | not built |
| GET    | `https://www.sircon.com/landingPages/states/minnesota/otherBiz/content.jsp` | `blocked-terms` | docs | not built |
| GET    | `https://www.pulseportal.com/` | `blocked-terms` | capture | not built |

Vertafore's terms allow only personal, non-commercial use and forbid building a database from the content. The
PULSE home page was captured once before the terms were read; its `errors/500.jsp` row comes from a wrong guessed
inquiry path.

### mngeo-health-facilities

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mngeo/health_facility_hospitals/FeatureServer/0/query` | `unclear` | sample, capture | not built |
| GET    | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mngeo/health_facility_nursing_boarding/FeatureServer/0/query` | `unclear` | sample, capture | not built |
| GET    | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mngeo/health_facility_hospitals/FeatureServer`, `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mngeo/health_facility_nursing_boarding/FeatureServer/0` | `unclear` | docs | not built |
| GET    | `https://operations.gis.data.mn.gov/api/publicdownload/download/494/metadata.pdf`, `https://operations.gis.data.mn.gov/api/publicdownload/download/495/metadata.pdf` | `unclear` | docs | not built |
| GET    | `https://operations.gis.data.mn.gov/api/publicdownload/download/494/health_facility_hospitals.zip`, `https://operations.gis.data.mn.gov/api/publicdownload/download/495/health_facility_nursing_boarding.zip` | `unclear` | docs | not built |
| GET    | `https://gis.data.mn.gov/api/search/v1/collections/all/items` | `unclear` | docs | not built |
| GET    | `https://www.health.state.mn.us/facilities/regulation/directory/providersearch.html` | `unclear` | docs | not built |

The last row is the full MDH directory, which answered automated clients with 403.

### mpca-wimn

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_pca/env_my_neighborhood/FeatureServer/0/query` | `open` | sample, capture | not built |
| GET    | `https://operations.gis.data.mn.gov/api/publicdownload/download/326/my_neighborhood_sites.csv`, `https://operations.gis.data.mn.gov/api/publicdownload/download/326/env_my_neighborhood.zip`, `https://operations.gis.data.mn.gov/api/publicdownload/download/326/env_my_neighborhood.gpkg` | `open` | docs | not built |
| GET    | `https://operations.gis.data.mn.gov/api/publicdownload/download/326/metadata.pdf` | `open` | docs | not built |
| GET    | `https://pca-gis02.pca.state.mn.us/arcgis/rest/services/WIMN/sites/MapServer/1/query` | `open` | docs | not built |
| GET    | `http://services.pca.state.mn.us/api/v1/wimn/sites`, `http://services.pca.state.mn.us/api/doc/v1/wimn/sites` | `open` | docs | not built |
| GET    | `https://webapp.pca.state.mn.us/wimn/site/<site_id>` | `open` | docs | not built |
| GET    | `https://operations.gis.data.mn.gov/api/publicdownload/download/274/aq_permits.csv`, `https://operations.gis.data.mn.gov/api/publicdownload/download/322/isw_permits.csv`, `https://operations.gis.data.mn.gov/api/publicdownload/download/325/mpca_agency_interests.csv` | `open` | docs | not built |

The MPCA license allows use "for any purpose" if the metadata travels with the data. `services.pca.state.mn.us/wimn`
answered with a Radware bot challenge; ingestion uses the Commons FeatureServer.

### age-liquor-licenses

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://app.dps.mn.gov/AGEDIS5/DataAccess/pages/welcome`, `https://app.dps.mn.gov/AGEDIS5/DataAccess/pages/license-search`, `https://app.dps.mn.gov/AGEDIS5/DataAccess/pages/owner-officers-search` | `unclear` | capture | not built |
| POST   | `https://app.dps.mn.gov/AGEDIS5/DataAccess/_invoke/GetPage` | `unclear` | sample, capture | not built |
| POST   | `https://app.dps.mn.gov/AGEDIS5/DataAccess/_invoke/Execute` | `unclear` | capture | not built |
| GET    | `https://app.dps.mn.gov/AGEDIS5/DataAccess/pages/permit-search`, `https://app.dps.mn.gov/AGEDIS5/DataAccess/pages/brand-search` | `unclear` | docs | not built |

The DPS terms have no bot clause, but the host's Radware bot manager answered a plain HTTP client's second request
with a 302 challenge; the POST to `https://app.dps.mn.gov/c99a4269-161c-4242-a3f0-28d44fa6ce24` in the capture is
that bot manager's sensor, not data.

### minneapolis-licenses

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services/Active_Rental_Licenses/FeatureServer/0/query` | `open` | sample, capture | not built |
| GET    | `https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services/On_Sale_Liquor/FeatureServer/0/query` | `open` | sample, capture | not built |
| GET    | `https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services/Off_Sale_Liquor/FeatureServer/0/query` | `open` | sample, capture | not built |
| GET    | `https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services/Plumber_Gas_Specific/FeatureServer/0/query`, `https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services/Mechanical_Heating/FeatureServer/0/query`, `https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services/Residential_Specialty/FeatureServer/0/query` | `open` | docs | not built |
| GET    | `https://opendata.minneapolismn.gov/api/search/v1/collections/dataset/items` | `open` | docs | not built |

All items are CC0. The three trade license layers are stale (every row expired by 2024-12-01) and are not ingested.
Saint Paul's open data `Liquor_Licenses` view
(`https://services1.arcgis.com/9meaaHE3uiba0zr8/arcgis/rest/services/Liquor_Licenses/FeatureServer/0`, 306 rows) has
not changed since 2025-07-01; current Saint Paul licenses are under `saint-paul-licenses`.

### saint-paul-licenses

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| POST   | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/search/search` | `unclear` | capture, sample | not built |
| GET    | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/licenses/business/{CaseId}` | `unclear` | capture, sample | not built |
| GET    | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/licenses/professional/{CaseId}` | `unclear` | sample | not built |
| POST   | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/businessEntities/search/search` | `unclear` | capture, sample | not built |
| POST   | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/entity/contacts/search/search` | `unclear` | capture, sample | not built |
| GET    | `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/licenses/business/licensestatus`, `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/licenses/business/businessstatus`, `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/licenses/business/businessTypes`, `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/licenses/business/companyTypes`, `https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov/licenses/professional/status` | `unclear` | capture | not built |

The search is the permit search with `FilterModule: 10`. License contacts answer 412 (not public); the other
calls the detail page makes (holds, inspections, fees, attachments, custom fields) are in
`captures/saint-paul-licenses/endpoints.json`.

### shakopee-licenses

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| POST   | `https://shakopeemn-energovpub.tylerhost.net/apps/selfservice/api/energov/search/search` | `unclear` | sample | not built |
| GET    | `https://shakopeemn-energovpub.tylerhost.net/apps/selfservice/api/energov/licenses/business/{CaseId}` | `unclear` | capture | not built |
| POST   | `https://shakopeemn-energovpub.tylerhost.net/apps/selfservice/api/energov/entity/contacts/search/search` | `unclear` | capture, sample | not built |
| POST   | `https://shakopeemn-energovpub.tylerhost.net/apps/selfservice/api/energov/businessEntities/search/search` | `unclear` | capture | not built |

The search is the Saint Paul license search body with this tenant's headers. License contacts are public here.

### cottage-grove-licenses

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| POST   | `https://eplcss.cottagegrovemn.gov/energov_prod/selfservice/api/energov/search/search` | `unclear` | sample | not built |
| GET    | `https://eplcss.cottagegrovemn.gov/energov_prod/selfservice/api/energov/licenses/business/{CaseId}` | `unclear` | docs | not built |
| POST   | `https://eplcss.cottagegrovemn.gov/energov_prod/selfservice/api/energov/entity/contacts/search/search` | `unclear` | sample | not built |

The capture of a license page recorded only the app shell; the calls above were made with curl.

### maplewood-licenses

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://aca-prod.accela.com/MAPLEWOOD/Cap/CapHome.aspx?module=Licenses&TabName=Licenses` | `unclear` | capture, sample | not built |
| POST   | `https://aca-prod.accela.com/MAPLEWOOD/Cap/CapHome.aspx?module=Licenses&TabName=Licenses` | `unclear` | capture, sample | not built |
| GET    | `https://aca-prod.accela.com/MAPLEWOOD/Cap/CapDetail.aspx?Module=Licenses&TabName=Licenses&capID1={id1}&capID2={id2}&capID3={id3}&agencyCode=MAPLEWOOD` | `unclear` | sample | not built |

### roseville-licenses

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://aca-prod.accela.com/ROSEVILLE_MN/Cap/CapHome.aspx?module=Licenses&TabName=Licenses` | `unclear` | capture, sample | not built |
| POST   | `https://aca-prod.accela.com/ROSEVILLE_MN/Cap/CapHome.aspx?module=Licenses&TabName=Licenses` | `unclear` | capture, sample | not built |
| GET    | `https://aca-prod.accela.com/ROSEVILLE_MN/Cap/CapDetail.aspx?Module=Licenses&TabName=Licenses&capID1={id1}&capID2={id2}&capID3={id3}&agencyCode=ROSEVILLE_MN` | `unclear` | docs | not built |

Both are the permit sites' Accela WebForms search with `module=Licenses`.

### duluth-licenses

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| POST   | `https://eplace.duluthmn.gov/energov_prod/selfservice/api/energov/search/search` | `unclear` | sample | not built |

Out of scope until the city allows commercial use (see `duluth-permits`).

### rochester-licenses

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://aca-prod.accela.com/ROCHESTER/Cap/CapHome.aspx?module=Licenses&TabName=Licenses` | `unclear` | capture, sample | not built |
| POST   | `https://aca-prod.accela.com/ROCHESTER/Cap/CapHome.aspx?module=Licenses&TabName=Licenses` | `unclear` | capture, sample | not built |
| GET    | `https://aca-prod.accela.com/ROCHESTER/Cap/CapDetail.aspx?Module=Licenses&TabName=Licenses&capID1={id1}&capID2={id2}&capID3={id3}&agencyCode=ROCHESTER` | `unclear` | sample | not built |

Rental housing licenses only; the same Accela WebForms search as `maplewood-licenses`.

### bloomington-licenses

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.bloomingtonmn.gov/lic/business-licensing` | `unclear` | sample | not built |
| GET    | `https://www.bloomingtonmn.gov/eh/rental-housing-licensing-and-inspection-program` | `unclear` | sample | not built |
| GET    | `https://www.bloomingtonmn.gov/bldg/contractor-licensing-and-testing` | `unclear` | sample | not built |

Information pages and application forms only; no license data is published (skipped).

### courtlistener

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET, HEAD | `https://com-courtlistener-storage.s3-us-west-2.amazonaws.com/bulk-data/dockets-2026-09-30.csv.bz2` | `open` | docs | not built |
| GET, HEAD | `https://com-courtlistener-storage.s3-us-west-2.amazonaws.com/bulk-data/opinion-clusters-2026-09-30.csv.bz2` | `open` | docs | not built |
| GET, HEAD | `https://com-courtlistener-storage.s3-us-west-2.amazonaws.com/bulk-data/courts-2026-09-30.csv.bz2` | `open` | docs | not built |
| GET    | `https://com-courtlistener-storage.s3-us-west-2.amazonaws.com/?list-type=2&prefix=bulk-data/` | `open` | docs | not built |
| GET    | `https://www.courtlistener.com/api/rest/v4/search/` | `key` | docs | not built |

The bulk keys are `bulk-data/<type>-<YYYY-MM-DD>.csv.bz2`, a new set each quarter; the S3 listing stops at early
2025 keys. The REST API needs a token and, for a product, a commercial agreement.

### dnr-lakefinder

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://maps.dnr.state.mn.us/cgi-bin/lakefinder/search.cgi` | `unclear` | sample, capture | not built |
| GET    | `https://maps.dnr.state.mn.us/cgi-bin/lakefinder/detail.cgi` | `unclear` | sample | not built |
| GET    | `https://maps.dnr.state.mn.us/cgi-bin/climatology/ice_out_by_lake.cgi`, `https://maps.dnr.state.mn.us/cgi-bin/climatology/ice_in_by_lake.cgi`, `https://maps.dnr.state.mn.us/cgi-bin/climatology/ice_out_by_lake_as_csv.cgi`, `https://maps.dnr.state.mn.us/cgi-bin/climatology/ice_in_by_lake_as_csv.cgi` | `unclear` | docs | not built |
| GET    | `https://maps.dnr.state.mn.us/cgi-bin/lakefinder/water_levels_export.cgi`, `https://maps.dnr.state.mn.us/cgi-bin/lakefinder/hydrograph_cgi.py` | `unclear` | docs | not built |
| GET    | `https://maps.dnr.state.mn.us/cgi-bin/compass/feature_list.cgi`, `https://maps.dnr.state.mn.us/cgi-bin/compass/feature_detail.cgi` | `unclear` | docs | not built |
| GET    | `https://maps.dnr.state.mn.us/cgi-bin/offices.cgi`, `https://maps.dnr.state.mn.us/cgi-bin/gazetteer/gazetteer2.cgi`, `https://maps.dnr.state.mn.us/cgi-bin/mapserv/lakefinder_kml` | `unclear` | capture, docs | not built |
| GET    | `https://www.dnr.state.mn.us/lakefind/index.html`, `https://www.dnr.state.mn.us/lakefind/search.html`, `https://www.dnr.state.mn.us/lakefind/lake.html`, `https://www.dnr.state.mn.us/lakefind/showreport.html`, `https://www.dnr.state.mn.us/lakefind/showstocking.html`, `https://www.dnr.state.mn.us/lakefind/ice.html`, `https://www.dnr.state.mn.us/lakefind/showlevel.html`, `https://www.dnr.state.mn.us/lakefind/was/report.html`, `https://www.dnr.state.mn.us/lakefind/fca/report.html` | `unclear` | capture | not built |

No bot clause, but commercial use of DNR data needs a signed DNR Data License Agreement
([docs/sources/dnr-lakefinder.md](sources/dnr-lakefinder.md)).

### dnr-commons

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_dnr/struc_water_access_sites/FeatureServer/0/query` | `unclear` | sample | not built |
| GET    | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_dnr/bdry_dnr_lrs_prk/FeatureServer/0/query` | `unclear` | docs | not built |
| GET    | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_dnr/trans_state_trails_minnesota/FeatureServer/0/query`, `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_dnr/trans_state_park_trails_roads/FeatureServer/0/query` | `unclear` | docs | not built |
| GET    | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_dnr/struc_state_forest_campgrounds/FeatureServer/0/query`, `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_dnr/struc_dnr_wld_mgmt_areas_pub/FeatureServer/0/query`, `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_dnr/bdry_dnr_leg_hunting_prk_pub/FeatureServer/0/query` | `unclear` | docs | not built |
| GET    | `https://operations.gis.data.mn.gov/api/publicdownload/download/835/metadata.pdf`, `https://operations.gis.data.mn.gov/api/publicdownload/download/835/trans_state_trails_minnesota.zip` | `unclear` | docs | not built |
| GET    | `https://gis.data.mn.gov/api/search/v1/collections/all/items` | `open` | docs | not built |

Commercial use needs the same signed DNR Data License Agreement as `dnr-lakefinder`.

### mndot-511

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://api-511x-mn.carsprogram.org/events/map-features` | `unclear` | sample, capture | not built |
| GET    | `https://api-511x-mn.carsprogram.org/cameras/map-features`, `https://api-511x-mn.carsprogram.org/custom/map-features` | `unclear` | capture | not built |
| GET    | `https://api-511x-mn.carsprogram.org/cms/messages/status/ACTIVE`, `https://api-511x-mn.carsprogram.org/cms/campaigns/status/ACTIVE`, `https://api-511x-mn.carsprogram.org/cms/floodgates/status/ACTIVE`, `https://api-511x-mn.carsprogram.org/cms/webAppOnlyFloodgates/status/ACTIVE` | `unclear` | capture | not built |
| GET    | `https://api-511x-mn.carsprogram.org/locations/popular-routes`, `https://api-511x-mn.carsprogram.org/locations/popular-areas`, `https://api-511x-mn.carsprogram.org/rest-areas`, `https://api-511x-mn.carsprogram.org/rwis`, `https://api-511x-mn.carsprogram.org/signs`, `https://api-511x-mn.carsprogram.org/avl`, `https://api-511x-mn.carsprogram.org/commercial` | `unclear` | capture, docs | not built |
| GET    | `https://new.511mn.org/configs/main.json`, `https://511mn.org/data/popular-areas.json` | `unclear` | capture | not built |
| GET    | `https://mn.carsprogram.org/hub/data/feu-t.xml`, `https://mn.carsprogram.org/hub/data/feu-g.xml`, `https://mn.carsprogram.org/hub/data/feu-m.xml`, `https://mn.carsprogram.org/hub/data/feu-w.xml`, `https://mn.carsprogram.org/hub/data/waze/cifs.xml` | `login` | docs | not built |

511mn.org shows no terms; the official XML feeds need a login requested from Castle Rock
([docs/sources/mndot-511.md](sources/mndot-511.md)).

### mndot-wzdx

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://mn.carsprogram.org/carsapi_v1/api/wzdx` | `open` | sample | not built |
| GET    | `https://mn.carsprogram.org/hub/index.jsf` | `open` | docs | not built |

CC0 public domain, stated in the feed header.

### metro-transit

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://svc.metrotransit.org/nextrip/{stop_id}` | `unclear` | sample, docs | not built |
| GET    | `https://svc.metrotransit.org/nextrip/{route_id}/{direction_id}/{place_code}` | `unclear` | docs | not built |
| GET    | `https://svc.metrotransit.org/nextrip/routes`, `https://svc.metrotransit.org/nextrip/agencies` | `unclear` | sample | not built |
| GET    | `https://svc.metrotransit.org/nextrip/directions/{route_id}`, `https://svc.metrotransit.org/nextrip/stops/{route_id}/{direction_id}`, `https://svc.metrotransit.org/nextrip/stopid/{street}`, `https://svc.metrotransit.org/nextrip/vehicles/{route_id}`, `https://svc.metrotransit.org/nextrip/shape/{route_id}` | `unclear` | docs | not built |
| GET    | `https://svc.metrotransit.org/swagger/docs/v2/nextrip`, `https://svc.metrotransit.org/swagger/docs/v1/alerts`, `https://svc.metrotransit.org/swagger/docs/v1/tripplanner`, `https://svc.metrotransit.org/swagger/docs/v1/schedule` | `open` | sample, docs | not built |
| GET    | `https://svc.metrotransit.org/mtgtfs/gtfs.zip` | `unclear` | docs | not built |
| GET    | `https://arcgis.metc.state.mn.us/data2/rest/services/transportation/Transit_Stops/FeatureServer/0/query` | `open` | docs | not built |

No license or terms are published for NexTrip or GTFS; the Met Council's Commons transit layers are public domain.

### mde-schools

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mde/struc_school_program_locs/FeatureServer/0/query` | `open` | sample | not built |
| GET    | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mde/struc_school_program_locs/FeatureServer/0` | `open` | sample | not built |
| GET    | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mde/struc_school_buildings/FeatureServer/0/query` | `open` | sample | not built |
| GET    | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mde/bdry_school_district_boundaries/FeatureServer/0/query` | `open` | sample | not built |
| GET    | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mde/bdry_school_attendance_areas/FeatureServer/0/query` | `open` | sample | not built |
| GET    | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mde/struc_pubschool_2000s/FeatureServer/0/query`, `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mde/struc_nonpubschool_2000s/FeatureServer/0/query`, `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mde/struc_schooldistrictctr_2000s/FeatureServer/0/query`, `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mde/bdry_school_district_1990s/FeatureServer/0/query` | `open` | docs | not built |
| GET    | `https://gis.data.mn.gov/api/search/v1/collections/dataset/items` | `open` | sample | not built |

MDE and MnGeo grant the right "to use it for any purpose".

### mde-report-card

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://rc.education.mn.gov/` | `unclear` | capture | not built |
| GET    | `https://rc.education.mn.gov/api/embed/error-page/` | `unclear` | capture | not built |
| GET    | `https://education.mn.gov/MDE/Data/` | `unclear` | docs | not built |
| GET    | `https://public.education.mn.gov/MDEAnalytics/DataTopic.jsp` | `unclear` | docs | not built |

The Report Card and the MDE site answered with a Radware hCaptcha challenge (`validate.perfdrive.com`), and the
Data Reports and Analytics host timed out, so nothing was read.

### nces-ccd

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://services1.arcgis.com/Ua5sjt3LWTPigjyD/ArcGIS/rest/services/School_Characteristics_Current/FeatureServer/1/query` | `open` | sample | not built |
| GET    | `https://services1.arcgis.com/Ua5sjt3LWTPigjyD/ArcGIS/rest/services/School_Characteristics_Current/FeatureServer` | `open` | sample | not built |
| GET    | `https://services1.arcgis.com/Ua5sjt3LWTPigjyD/ArcGIS/rest/services/School_District_Characteristics_Current/FeatureServer/0/query` | `open` | sample | not built |
| GET    | `https://services1.arcgis.com/Ua5sjt3LWTPigjyD/ArcGIS/rest/services` | `open` | sample | not built |
| GET    | `https://www.arcgis.com/sharing/rest/content/items/5cd68dad64f641f6b847367493e92657` | `open` | sample | not built |
| GET    | `https://educationdata.urban.org/api/v1/schools/ccd/directory/{year}/` | `unclear` | sample, docs | not built |

NCES EDGE layers are U.S. Government works (data.gov open licenses). The Urban Institute API is ODC-By, but its
robots.txt disallows `/api/`; not used.

### mpca-air

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://files.airnowtech.org/airnow/today/reportingarea.dat` | `unclear` | sample, docs | not built |
| GET    | `https://docs.airnowapi.org/docs/DataUseGuidelines.pdf` | `open` | sample | not built |
| GET    | `https://www.pca.state.mn.us/air/current-air-quality` | `unclear` | capture | not built |
| POST   | `https://www.pca.state.mn.us/c99a4269-161c-4242-a3f0-28d44fa6ce24` | `unclear` | capture | not built |
| GET    | `https://www.pca.state.mn.us/api/embed/error-page/` | `unclear` | capture | not built |

The MPCA page answered curl and headless Chrome with a Radware hCaptcha challenge; the POST and error-page rows are
that challenge's own calls. AirNow's guidelines ask users to return a signed form (docs/access-options.md).

### mpca-impaired-waters

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_pca/env_impaired_water_2024/FeatureServer/13/query` | `open` | sample | not built |
| GET    | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_pca/env_impaired_water_2024/FeatureServer/7/query` | `open` | sample | not built |
| GET    | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_pca/env_impaired_water_2024/FeatureServer/8/query` | `open` | sample | not built |
| GET    | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_pca/env_impaired_water_2024/FeatureServer` | `open` | sample | not built |
| GET    | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_pca` | `open` | sample | not built |
| GET    | `https://operations.gis.data.mn.gov/api/publicdownload/download/315/metadata.pdf` | `open` | sample | not built |
| GET    | `https://operations.gis.data.mn.gov/api/publicdownload/download/315/env_impaired_water_2024.zip` | `open` | docs | not built |
| GET    | `https://gis.data.mn.gov/api/search/v1/collections/all/items` | `open` | sample | not built |

Layers 0–16 share the `/query` shape; only the three read are listed. The 2026 draft and proposed lists and the
other MPCA water layers sit in the same folder.

### civicplus-agendas

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.washingtoncountymn.gov/AgendaCenter` | `open` | sample, capture | not built |
| POST   | `https://www.washingtoncountymn.gov/AgendaCenter/UpdateCategoryList` | `open` | sample | not built |
| GET    | `https://www.washingtoncountymn.gov/AgendaCenter/ViewFile/Agenda/{_MMDDYYYY-id}` | `open` | sample | not built |
| GET    | `https://www.washingtoncountymn.gov/AgendaCenter/ViewFile/Minutes/{_MMDDYYYY-id}` | `open` | sample | not built |
| GET    | `https://www.washingtoncountymn.gov/AgendaCenter/PreviousVersions/{id}` | `open` | sample | not built |
| GET    | `https://www.washingtoncountymn.gov/AgendaCenter/Search/` | `open` | sample | not built |
| GET    | `https://www.washingtoncountymn.gov/RSSFeed.aspx` | `open` | sample | not built |
| GET    | `https://www.anokacountymn.gov/AgendaCenter` | `open` | sample | not built |
| GET    | `https://www.maplegrovemn.gov/AgendaCenter` | `open` | sample | not built |
| GET    | `https://www.ci.stcloud.mn.us/AgendaCenter` | `open` | sample | not built |
| GET    | `https://www.washingtoncountymn.gov/api/v1/SplashModal/Get` | `open` | capture | not built |
| GET    | `https://residentagent.civicplus.com/api/v1/public/agents/2697C5C0-3712-4215-8A36-657C8D1B5526/configuration` | `open` | capture | not built |

Every CivicPlus site serves the same Agenda Center paths; only the landing pages read are listed for the other
sites. `Search/` answered 404 with the parameters the page script builds. The last two rows are site chrome
(splash modal, chat agent config) with no meeting data.

### legistar-meetings

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://webapi.legistar.com/v1/stpaul/events?$filter=...&$orderby=EventDate,EventId` | `unclear` | sample | `mndex_upcoming_meetings` |
| GET    | `https://webapi.legistar.com/v1/dakota/events?$filter=...&$orderby=EventDate,EventId` | `unclear` | sample | `mndex_upcoming_meetings` |
| GET    | `https://webapi.legistar.com/v1/stpaul/bodies` | `unclear` | docs | not used |
| GET    | `https://webapi.legistar.com/v1/dakota/bodies` | `unclear` | docs | not used |
| GET    | `https://webapi.legistar.com/v1/hennepin/bodies` | `unclear` | docs | not used |
| GET    | `https://webapi.legistar.com/v1/ramseycounty/bodies` | `unclear` | docs | not used |

Probed 2026-12-10. The filter is an OData `EventDate` window (docs/sources/legistar-meetings.md). Every row is
`unclear`: an Akamai edge answers 403 to Hennepin and Ramsey always, to Dakota's `/bodies`, and on 2026-12-10, after
about a dozen requests in an hour, to every request from this machine.

### leg-schedule

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://www.leg.mn.gov/calendarday` | `open` | sample, capture | not built |
| GET    | `https://www.leg.mn.gov/cal?d1={M/D/YYYY}` | `open` | sample | not built |
| GET    | `https://www.leg.mn.gov/cal_details?id={item id}&type=day&d1={M/D/YYYY}` | `open` | sample | not built |
| GET    | `https://www.leg.mn.gov/cal.aspx?type=week` | `open` | sample | not built |
| GET    | `https://www.lrl.mn.gov/media/file?mtgid={n}` | `open` | sample | not built |
| GET    | `https://www.house.mn.gov/Schedules/{MDYYYY}` | `open` | sample | not built |
| GET    | `https://www.mnsenate.gov/schedule/senate/upcoming-all` | `open` | sample | not built |
| GET    | `https://www.leg.state.mn.us/search` | `open` | capture | not built |

`/cal` with `type=all`, `type=week` or `type=single&mtgid=` uses the same path. The House and Senate schedule
pages (linked from the calendar as `house.leg.state.mn.us` and `senate.mn`, which redirect) render their
meetings by script, so the samples hold only the page shell; the combined calendar covers both chambers.

### sos-election-results

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET    | `https://electionresultsfiles.sos.mn.gov/{YYYYMMDD}/ussenate.txt` | `blocked-terms` | sample | not built |
| GET    | `https://electionresultsfiles.sos.mn.gov/{YYYYMMDD}/ushouse.txt` | `blocked-terms` | sample | not built |
| GET    | `https://electionresultsfiles.sos.mn.gov/{YYYYMMDD}/Governor.txt` | `blocked-terms` | sample | not built |
| GET    | `https://electionresultsfiles.sos.mn.gov/{YYYYMMDD}/stsenate.txt` | `blocked-terms` | sample | not built |
| GET    | `https://electionresultsfiles.sos.mn.gov/{YYYYMMDD}/LegislativeByDistrict.txt` | `blocked-terms` | sample | not built |
| GET    | `https://electionresultsfiles.sos.mn.gov/{YYYYMMDD}/cntyRaces.txt` | `blocked-terms` | sample | not built |
| GET    | `https://electionresultsfiles.sos.mn.gov/{YYYYMMDD}/local.txt` | `blocked-terms` | sample | not built |
| GET    | `https://electionresultsfiles.sos.mn.gov/{YYYYMMDD}/judicial.txt` | `blocked-terms` | sample | not built |
| GET    | `https://electionresultsfiles.sos.mn.gov/{YYYYMMDD}/allracesbyprecinct.txt` | `blocked-terms` | sample | not built |
| GET    | `https://electionresultsfiles.sos.mn.gov/{YYYYMMDD}/pctstats.txt` | `blocked-terms` | sample | not built |
| GET    | `https://electionresults.sos.mn.gov/` | `blocked-terms` | sample | not built |
| GET    | `https://pollfinder.sos.mn.gov/` | `blocked-terms` | sample | not built |

The SOS site terms forbid data collection with or without bots; these were fetched once on 2026-12-07 before the
terms were checked, and are not fetched again (docs/sources/sos-election-results.md).
