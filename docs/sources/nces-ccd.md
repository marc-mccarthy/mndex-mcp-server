# NCES Common Core of Data (EDGE school and district characteristics)

Created: 2026-12-07 · Last updated: 2026-12-07

The National Center for Education Statistics (NCES, U.S. Department of Education) publishes the Common Core of Data
for every public school and district, joined to point and boundary locations by its EDGE program, as ArcGIS Online
FeatureServers with no key. It is the free route to Minnesota school enrollment while MDE's own Report Card sits
behind a captcha (`mde-report-card`). Registry entry: `nces-ccd`.

Result: `cost_model: free`, `automation_allowed: yes`, `status: verified`, priority 2, live.

## Endpoints

Base `https://services1.arcgis.com/Ua5sjt3LWTPigjyD/ArcGIS/rest/services` (service list: `?f=json`), standard
ArcGIS `/query`, `maxRecordCount` 2000, `supportsPagination` true. Filter Minnesota with `where=LSTATE='MN'` (the
stored value is `MN ` with a trailing space; the equality still matches).

| Layer | Minnesota rows (2026-12-07) | Notes |
| ----- | --------------------------- | ----- |
| `School_Characteristics_Current/FeatureServer/1` | 2,781 | Public schools, 2024-2025: enrollment by grade, sex and race, teachers, lunch eligibility |
| `School_District_Characteristics_Current/FeatureServer/0` | 329 | Districts, 2024-2025: schools, students, teachers, ratio (district polygons) |
| `Public_School_Locations_Current`, `Private_School_Locations_Current`, `School_District_Office_Locations_Current`, `School_Districts_Current`, `Locale_Current`, `School_Neighborhood_Poverty_Estimates_Current`, `Postsecondary_School_Locations_Current` | not counted | Other EDGE layers on the same host |

Item `5cd68dad64f641f6b847367493e92657` (Public School Characteristics - Current, owner `OpenDataMgr_NCES`,
modified 2026-07) carries the license (`https://www.arcgis.com/sharing/rest/content/items/<id>?f=json`).

Also seen: the Urban Institute's Education Data Portal API
(`https://educationdata.urban.org/api/v1/schools/ccd/directory/<year>/?fips=27`, 2,855 Minnesota schools for 2024,
ODC-By), which repackages the same CCD data. Its robots.txt says `Disallow: /api/`, so the NCES service is the route
to use.

Samples: `edge-services.json` (service list), `edge-school-characteristics-service.json`,
`edge-school-characteristics-item.json`, `edge-school-characteristics-mn-sample.json` (two schools),
`edge-district-characteristics-service.json`, `edge-district-characteristics-mn-sample.json` (two districts),
`edp-schools-directory-2024-one.json`, `edp-terms.html`. Fixture: `fixtures/nces-ccd.json`
(`school_characteristics`, `district_characteristics`).

## Fields

School: `NCESSCH` (12-digit NCES school id), `SURVYEAR` (`2024-2025`), `LEAID` (NCES district id), `ST_LEAID`
(`MN-<type 2><number 4>`, e.g. `MN-010712`), `LEA_NAME`, `SCH_NAME`, `LSTREET1`, `LSTREET2`, `LCITY`, `LSTATE`,
`LZIP`, `LZIP4`, `PHONE`, `CHARTER_TEXT`, `VIRTUAL`, `GSLO`, `GSHI`, `SCHOOL_LEVEL`, `STATUS`, `SCHOOL_TYPE_TEXT`,
`SY_STATUS_TEXT`, `ULOCALE` (`33-Town: Remote`), `NMCNTY`, `CNTY` (FIPS), `TOTFRL`, `FRELCH`, `REDLCH`,
`DIRECTCERT`, grade counts `PK`, `KG`, `G01`–`G13`, `UG`, `AE`, `TOTMENROL`, `TOTFENROL`, `TOTAL`, `MEMBER`, `FTE`
(teachers), `STUTERATIO`, race counts by sex and total (`AM`, `AS_`, `BL`, `HP`, `HI`, `TR`, `WH` and their `ALM`,
`ALF` forms), `LATCOD`, `LONCOD`. `-2` means not applicable (a grade the school does not offer).

District: `SURVYEAR`, `STATENAME`, `LEAID`, `ST_LEAID`, `LEA_NAME`, address fields, `LEA_TYPE`, `LEA_TYPE_TEXT`
(`1-Regular local school district ...`), `GSLO`, `GSHI`, `SY_STATUS_TEXT` (`1-Open`), `SCH` (operational schools),
`MEMBER`, `TOTTCH`, `STUTERATIO`, `LOCALE_TEXT`, `CONAME`, `COID` (county FIPS), `PHONE`, `Lat`, `Long`.

## Terms

- Item `licenseInfo`: "Terms of use: https://resources.data.gov/open-licenses/" (U.S. Government works, public
  domain). `accessInformation`: "NCES EDGE". No key, fee or rate limit.
- Urban Institute (not used): "All data made available via the Education Data Portal in any form is licensed to you
  under the Open Data Commons Attribution License (ODC-By) v1.0"; robots.txt `Crawl-delay: 1`, `Disallow: /api/`.

## Join keys

`NCESSCH` equals `fed_schnum` in `mde-schools` program locations; `ST_LEAID` (`MN-` + MDE district type and number)
equals MDE's `<sdtype><sdnumber>`; `CNTY`/`COID` county FIPS; school point (lat/long).

## Notes

- Live (DATA DESIGN 1): a real ArcGIS `/query`; nothing joins on it in D1. A school profile tool reads `mde-schools`
  and this layer by `NCESSCH` and caches for a day; the data changes once a year.
- Covers public schools only; nonpublic schools are in `mde-schools` (and NCES `Private_School_Locations_Current`).
