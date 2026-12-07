# Minneapolis Food Inspections

Created: 2026-12-06 · Last updated: 2026-12-06

Routine, follow-up and verification inspections of every food business the City of Minneapolis licenses
(restaurants, groceries, food trucks, caterers, schools and other institutions), with the score and each
violation the inspector wrote up. Published on the city's ArcGIS Hub portal:
<https://opendata.minneapolismn.gov/datasets/cityoflakes::food-inspections/about>, Hub item
`4eea8bf452e34f8c9d9ac07c54c0b4ab`. The city's health inspection lookup dashboard reads the same data.
Registry entry: `minneapolis-food-inspections`.

Minneapolis inspects its own food businesses. Hennepin County Environmental Health inspects them in some
suburbs, and the Minnesota Department of Health in the rest; neither was found to publish results as data.

## Terms

- ArcGIS item `licenseInfo`: "CC0 ... To the extent possible under law, City of Minneapolis has waived all
  copyright and related or neighboring rights to Open Data." It adds that the City "does not warrant or
  guarantee that the Geographic Information Systems (GIS) data or maps are complete, current, or accurate."
- City Open Data Policy and robots.txt: the same as for `minneapolis-permits`
  ([source doc](minneapolis-permits.md#terms)); `services.arcgis.com` has no robots.txt rules.

Result: `automation_allowed: yes`, `cost_model: free`.

## Endpoints

Base: `https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services/Food_Inspections/FeatureServer`
(ArcGIS Online, no auth, capability `Query` only, `maxRecordCount` 16000, pagination, `orderByFields` and
statistics supported).

| Endpoint             | Use                                                            |
| -------------------- | -------------------------------------------------------------- |
| `GET {base}`         | Service info: one layer, `0` `Food_Inspections`                |
| `GET {base}/0`       | Layer info: fields, `editingInfo.dataLastEditDate`             |
| `GET {base}/0/query` | Records (used for ingestion) and statistics                    |

Query params: `where` (SQL, e.g. `DateOfInspection >= TIMESTAMP '2026-11-01 00:00:00'`), `outFields=*`,
`orderByFields=InspectionIDNumber,ViolationIDNumber`, `resultOffset` and `resultRecordCount` ≤ 16000,
`returnGeometry=false` (Latitude and Longitude are attributes), `f=json`. `exceededTransferLimit: true`
marks more pages. `returnCountOnly=true` and `outStatistics` with `groupByFieldsForStatistics` give counts;
`countDistinct` is rejected.

The Hub also serves the item JSON and metadata (`https://www.arcgis.com/sharing/rest/content/items/<id>`,
`.../info/metadata/metadata.xml`) and a CSV export through `opendata.arcgis.com/api/v3/datasets`; ingestion
needs neither.

## Size and freshness (2026-12-06)

- 46,296 rows, inspections dated 2023-01-03 to 2026-12-03. The city says it keeps the current year and the
  three before it, so the oldest year drops off each January.
- One row per violation, plus one row per inspection with `ViolationIDNumber` -1 and no violation fields
  (both sampled inspections had one). There are 7,542 such rows, so about 7,500 inspections: Restaurant
  4,588, Institution 1,333, Grocery 621, Food Truck 275, Board and Lodging 240, Meat Market 223, others
  under 100. Every `InspectionResult` is `Complete`.
- Rows by year: 2023 10,786; 2024 11,647; 2025 12,397; 2026 11,466 (to 2026-12-03). About 82% are Routine,
  17% Follow-Up and under 1% VerRec.
- Item description: "refreshed on a weekly basis on Fridays at 2:45 AM". `dataLastEditDate` 2026-12-04.
- About 35 MB in D1 at roughly 750 bytes per row (the violation text and comments are long).

## Incremental fetch

There is no modified-date field, and `OBJECTID` changes with each weekly republish. Key rows by
`InspectionIDNumber` and `ViolationIDNumber`. So:

- Daily, the layer's `dataLastEditDate` is checked; after each weekly republish, fetch rows with
  `DateOfInspection` in the last 60 days (about 2,000 rows, one page) and upsert with `content_hash`;
  violation status can change on a follow-up.
- Monthly: a full pass (3 pages of 16,000) sets `removed_at` on rows gone from the layer, which is how the
  oldest year leaves each January.

## Fields

| Field                    | Type            | Notes                                                                  |
| ------------------------ | --------------- | ---------------------------------------------------------------------- |
| `OBJECTID`               | int             | Not stable across republishing                                         |
| `HealthFacilityIDNumber` | string(25)      | City food license number, e.g. `LIC421762`; the facility key           |
| `FacilityCategory`       | string(17)      | `RESTAURANT`, `INSTITUTION`, `GROCERY`, `FOOD TRUCK`, and so on        |
| `BusinessName`           | string(300)     | Licensee, often the legal entity (`PNM GROUP LLC.`)                    |
| `RiskLevel`              | string(10)      | `1` to `3`                                                             |
| `FullAddress`            | string(250)     | Site address, uppercase; also split into `AddrNum`, `AddrNumSuffix`, `StreetName`, `StreetType`, `PostDir`, `Unit` |
| `City`, `State`, `County`, `ZipCode` | string | Always Minneapolis, MN, Hennepin                                  |
| `InspectionType`         | string(10)      | `Routine`, `Follow-Up`, `VerRec`                                       |
| `InspectionResult`       | string(10)      | `Complete`                                                             |
| `DateOfInspection`       | date (epoch ms) | Inspection date                                                        |
| `InspectionIDNumber`     | int             | Inspection key                                                         |
| `InspectionScore`        | int             | 100 minus the violation points; repeated on every row                  |
| `ViolationIDNumber`      | int             | Violation key; -1 on the inspection's header row                       |
| `FoodCodeItem`           | string(300)     | Rule cited, e.g. `MN Rule 4626.0400A`                                  |
| `FoodCodeText`           | string          | Plain text of the rule                                                 |
| `InspectorComments`      | string          | What the inspector saw and asked for                                   |
| `ViolationPriority`      | string(300)     | `Priority1`, `Priority2`, `Priority3`                                  |
| `ViolationStatus`        | string(300)     | e.g. `Observed`                                                        |
| `ViolationPoints`        | int             | Points for this violation; 0 on the header row                         |
| `YearOfInspection`       | int             | Year of `DateOfInspection`                                             |
| `APN`                    | string(25)      | Hennepin County PID, 13 digits                                         |
| `Ward`, `Neighborhood`   | string(100)     | City ward and neighborhood                                             |
| `Latitude`, `Longitude`  | double          | Site point (WGS84); `X_WebMercator`, `Y_WebMercator` repeat it         |

## Join keys

- Parcel: `state_pin = '27053-' || APN`, the same scheme as `minneapolis-permits`, so property_profile can
  list a building's food inspections beside its permits.
- Business: `BusinessName` (often an LLC) to Part 2 business sources by normalized name, possible matches
  only; `HealthFacilityIDNumber` is the city's food license number.
- People: no person fields; sole proprietors' names can appear in `BusinessName`, which goes to
  `people_index` as a food license holder.

## Quirks

- The header row (`ViolationIDNumber` -1) carries the score; read the score from it, not by summing points.
- One `FacilityCategory` value is a single space.
- Dates are epoch milliseconds in UTC; inspections are stamped at local midnight.
- Breweries, nursing homes and hospitals are not published, per the city's inspection reports page.
