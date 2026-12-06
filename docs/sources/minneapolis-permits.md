# Minneapolis CCS Permits

Created: 2026-12-06 · Last updated: 2026-12-06

Construction Code Services permits for the City of Minneapolis: building (residential, commercial, site,
wrecking), plumbing and mechanical permits issued since 2016-12-01, each with the parcel, the applicant
(usually the contractor), the owner, the job value and the scope of work. Published on the city's ArcGIS Hub
portal: <https://opendata.minneapolismn.gov/datasets/cityoflakes::ccs-permits/about>, Hub item
`df4bfccbe60b42a6a93fb7bc1fd84cc0`. Registry entry: `minneapolis-permits`.

## Terms

- ArcGIS item `licenseInfo`: "CC0 ... To the extent possible under law, City of Minneapolis has waived all
  copyright and related or neighboring rights to Open Data." It adds that the City "does not warrant or
  guarantee that the Geographic Information Systems (GIS) data or maps are complete, current, or accurate."
- City Open Data Policy (2014): open data is "public information that should be freely available for use and
  re-use" ([policy](https://www.minneapolismn.gov/government/charter-and-code-of-ordinances/city-policies/open-data-policy)).
- robots.txt: `services.arcgis.com/robots.txt` returns "Invalid URL" (no rules). The Hub site
  (`opendata.minneapolismn.gov/robots.txt`) sets `Crawl-delay: 60` and disallows `/sites/`, `/admin/` and
  similar paths, none of which ingestion uses.

Result: `automation_allowed: yes`, `cost_model: free`.

## Endpoints

Base: `https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services/CCS_Permits/FeatureServer` (ArcGIS
Online, no auth, capability `Query` only, `maxRecordCount` 2000, pagination and `orderByFields` supported).

| Endpoint            | Use                                                        |
| ------------------- | ---------------------------------------------------------- |
| `GET {base}`        | Service info: one layer, `0` `CCS_Permits`                 |
| `GET {base}/0`      | Layer info: fields, `editingInfo.dataLastEditDate`         |
| `GET {base}/0/query` | Records (used for ingestion) and statistics               |

Query params: `where` (SQL, e.g. `issueDate >= TIMESTAMP '2026-11-01 00:00:00'` or
`status IN ('Issued','Open')`), `outFields=*`, `orderByFields=permitNumber`, `resultOffset` and
`resultRecordCount` ≤ 2000, `returnGeometry=false` (Latitude and Longitude are attributes), `f=json`.
`exceededTransferLimit: true` marks more pages. `returnCountOnly=true` and `outStatistics` with
`groupByFieldsForStatistics` give counts.

The Hub also serves the item JSON and metadata (`https://www.arcgis.com/sharing/rest/content/items/<id>`,
`.../info/metadata/metadata.xml`) and a CSV export through `opendata.arcgis.com/api/v3/datasets`; ingestion
needs neither.

## Size and freshness (2026-12-06)

- 402,744 permits, issued 2016-12-01 to 2026-12-04. By type: Plumbing 159,067; Res 110,964; Mechanical 88,575;
  Commercial 42,892; Wrecking 1,026; Site 220.
- By status: Closed 358,243; Issued 23,582; Expired 15,100; Cancelled 4,910; Open 900; a few In Process, Stop
  Work, Void, Withdrawn and Denied.
- `dataLastEditDate` 2026-12-05: the layer is republished daily, a day behind.
- About 240 MB in D1 at roughly 600 bytes per row.

## Incremental fetch

There is no modified-date field, and `OBJECTID` does not follow issue order (the newest permit has
`OBJECTID` 249134), so it is not a stable key; use `permitNumber`. Status changes after issue (Issued to
Closed, Expired or Cancelled). So:

- Daily: when `dataLastEditDate` has moved, fetch permits with `issueDate` or `completeDate` in the last 14 days,
  plus every permit whose status is still active (`Issued`, `Open`, `In Process`, `Stop Work`; 26,041 rows on
  2026-12-06), and upsert by `permitNumber` with `content_hash`.
- Every 30 days (and on the first load): a full pass catches the remaining status changes and sets `removed_at`
  on permits gone from the layer.
- Both page by keyset, `permitNumber > '<last>'` ordered by `permitNumber`, 1,000 rows a page, resuming across
  hourly ticks (checked live on 2026-12-06, as was the `TIMESTAMP '<date> 00:00:00'` filter).
- `src/ingest/minneapolis-permits.ts` stores the applicant as `contractor_name` unless the applicant's
  normalized name is the owner's (an owner who pulled their own permit).

## Fields

| Field                     | Type           | Notes                                                                 |
| ------------------------- | -------------- | --------------------------------------------------------------------- |
| `OBJECTID`                | int            | Not stable across republishing                                        |
| `permitNumber`            | string(22)     | Unique, e.g. `BLDG1214600`; the record ID                             |
| `permitType`              | string(20)     | `Res`, `Commercial`, `Site`, `Wrecking`, `Plumbing`, `Mechanical`     |
| `workType`                | string(20)     | Work within the trade, e.g. `Misc`, `Remodel`, `New`, `ExistRes`      |
| `occupancyType`           | string(18)     | e.g. `SFD`, `TFD`; often null for trade permits                       |
| `status`                  | string(20)     | See counts above                                                      |
| `milestone`               | string(32)     | Step within the status, e.g. `Inspection`, `Final Inspection`         |
| `issueDate`               | date (epoch ms) | Fees paid and work may start                                         |
| `completeDate`            | date (epoch ms) | Final inspection passed; null while open                             |
| `permit_Value`            | double         | Job value from the submitted scope; 0 for most trade permits          |
| `totalFees`               | double         | Permit fees, city fees and taxes                                      |
| `comments`                | string(510)    | Scope of work                                                         |
| `dwellingUnitsNew`        | string(508)    | Units added (a number as text)                                        |
| `dwellingUnitsEliminated` | string(508)    | Units removed (a number as text)                                      |
| `Display`                 | string(88)     | Site address, uppercase, e.g. `4111 30TH AVE S`                       |
| `APN`                     | string(28)     | Hennepin County PID, 13 digits                                        |
| `Latitude`, `Longitude`   | double         | Site point (WGS84)                                                    |
| `Neighborhoods_Desc`      | string(64)     | City neighborhood                                                     |
| `Wards`                   | string(4)      | City ward                                                             |
| `applicantName`           | string(112)    | Contractor or owner who pulled the permit                             |
| `applicantAddress1`, `applicantCity` | string | Applicant's address                                           |
| `fullName`                | string(156)    | Property owner (a person or a business)                               |

## Join keys

- Parcel: `state_pin = '27053-' || APN`. All 3 APNs checked on 2026-12-06 matched a Hennepin parcel in
  `metrogis-parcels` with the same street address.
- Contractor: `applicantName` is free text with no license number; match it to `dli-licenses` by normalized
  business name (possible matches only).
- People: `applicantName` and `fullName` go to `people_index` in their published roles (permit applicant,
  property owner).

## Quirks

- Names keep the applicant's own casing (`ROSKOP CONSTRUCTION`, `Geeksuite Exteriors`).
- `dwellingUnitsNew` and `dwellingUnitsEliminated` are numbers stored as text.
- Dates are epoch milliseconds in UTC.
