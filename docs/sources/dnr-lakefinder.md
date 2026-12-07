# DNR LakeFinder

Created: 2026-12-07 · Last updated: 2026-12-07

The Minnesota DNR's LakeFinder has a page per lake (by DOW number) with size and depth, fish species, invasive
species, special fishing regulations, and links to fisheries lake surveys, water access sites, fish stocking, ice
in/out dates, fish consumption advice and water levels. The pages are filled from JSON(P) endpoints on
`maps.dnr.state.mn.us`. Registry entry: `dnr-lakefinder`.

Result: `cost_model: non-commercial-only`, `automation_allowed: unclear`, `status: needs-human`, priority 1. The DNR
requires a signed Data License Agreement for commercial use (Terms below); MNdex is sold, so nothing is built until
the owner has one.

## Endpoints

| Endpoint | Notes |
| -------- | ----- |
| `https://maps.dnr.state.mn.us/cgi-bin/lakefinder/search.cgi?context=desktop&name=<name>&county=<n>` | Lake search; also `id=<DOW>`. JSON (JSONP with `callback`). `county=27` with an empty name returns every Hennepin basin (377 on 2026-12-07, 265 KB), so 87 calls list the state. No paging. |
| `https://maps.dnr.state.mn.us/cgi-bin/lakefinder/detail.cgi?type=lake_survey&id=<DOW>` | One lake's surveys. Other `type` values tried: `fish_stocking` answers `Unsupported detail type.` |
| `https://maps.dnr.state.mn.us/cgi-bin/climatology/ice_out_by_lake.cgi?id=<DOW>`, `ice_in_by_lake.cgi`, `ice_out_by_lake_as_csv.cgi`, `ice_in_by_lake_as_csv.cgi` | Ice out and ice in dates by year (seen in `ice.html`, not sampled). |
| `https://maps.dnr.state.mn.us/cgi-bin/lakefinder/water_levels_export.cgi?format=csv&id=<DOW>` | Water level readings (also `format=dbf`); `hydrograph_cgi.py` draws the chart as PNG. Not sampled. |
| `https://maps.dnr.state.mn.us/cgi-bin/compass/feature_list.cgi`, `feature_detail.cgi` | Water access sites (Recreation Compass). Not sampled. |
| `https://maps.dnr.state.mn.us/cgi-bin/offices.cgi?office=<code>` | The DNR area office for a lake's `officeCode`. |
| `https://maps.dnr.state.mn.us/cgi-bin/gazetteer/gazetteer2.cgi?type=county` | County list for the search form. |
| `https://maps.dnr.state.mn.us/cgi-bin/mapserv/lakefinder_kml?mode=nquery&lake=<DOW>` | KML of the lake outline. |
| `https://www.dnr.state.mn.us/lakefind/showstocking.html?downum=<DOW>`, `fca/report.html?downum=<DOW>` | Fish stocking and fish consumption reports: server-rendered HTML (Drupal proxy pages), no JSON call. |

Samples: `samples/dnr-lakefinder/search-minnetonka.json` (17 lakes named Minnetonka), `search-county-27.json`
(Hennepin), `detail-lake-survey-27013300.json` (Lake Minnetonka, 15 surveys). No fixture: the source is not built.

## Fields

Search result (`results[]`): `id` (DOW number, string of 8 digits), `name`, `county`, `county_id`, `nearest_town`,
`point` and `bbox` (EPSG:26915 and EPSG:4326), `morphology` (`area` acres, `littoral_area`, `max_depth`,
`mean_depth` feet, `shore_length` miles; 0 when unknown), `fishSpecies` (one comma-joined string in a list),
`invasiveSpecies`, `specialFishingRegs`, `apr_ids`, `mapid`, `border`, `notes`, and `resources` (0/1 flags:
`lakeSurvey`, `fishStocking`, `waterAccess`, `iceIn`, `iceOut`, `waterLevels`, `waterQuality`, `fca`, `lakeMap`,
`lakeHealth`, `sentinelLake`, `specialFishingRegs`).

Lake survey (`result`): `DOWNumber`, `lakeName`, `county`, `officeCode`, `areaAcres`, `littoralAcres`,
`maxDepthFeet`, `meanDepthFeet`, `shoreLengthMiles`, `averageWaterClarity`, `waterClarity` (`[date, feet]` pairs),
`accesses` (owner type, access type, comments, location), `sampledPlants`, and `surveys[]`: `surveyID`,
`surveyDate`, `surveyType`, `surveySubType`, `headerInfo`, `narrative`, `fishCatchSummaries`, `lengths`.

## Terms

- [Disclaimers, legal notices and policies](https://www.dnr.state.mn.us/aboutdnr/disclaimers_and_policies.html):
  "Individuals are granted permission to view or print information from this site for personal use and under fair
  use rights." "For commercial uses, including print publications, publication on other websites or in other
  formats or media," ... "permission is required." No clause on bots, scraping or data mining.
- [Data Requests for Commercial Use](https://www.dnr.state.mn.us/aboutdnr/data-requests-commercial-use.html): "Users
  intending to use these data sets for commercial use will need to complete and submit this form", the
  [Data License Agreement Form](https://files.dnr.state.mn.us/eco/lakemapping/agreement.pdf) (revised 11/2/2026):
  "a non-exclusive, non-sublicensable, limited license to extract information from, use, reproduce, distribute, and
  modify"; "Although derivative works may be created without restriction, the Dataset in its entirety, or portions
  thereof, may not be resold commercially or privately."; "If another specific license agreement issued by MNDNR is
  expressly associated with the Dataset listed above, that agreement prevails"; "This License term is five years.";
  "When these data are specifically used in an application, MNDNR must be acknowledged as contributing data."; "The
  terms and conditions of this agreement are accepted upon signature and return of this Agreement." It is signed by a
  DNR Data Steward. No fee is stated.
- The lake survey page itself: "you can access this data to develop custom reports and products - get the data"
  (linking `detail.cgi?type=lake_survey`).
- `maps.dnr.state.mn.us/robots.txt`: `User-agent: *` / `Disallow: /tmp/`. `www.dnr.state.mn.us` sits behind a
  Cloudflare JavaScript challenge in headless Chrome, but plain HTTP fetched its pages.

## Notes

- If the owner gets the agreement: store a lakes table from the 87 county searches (weekly), and each surveyed
  lake's latest surveys from `detail.cgi` (monthly, one call per lake whose `lakeSurvey` flag is 1), keyed by DOW number; tools would answer
  lake info, fish species and survey results by name, county or point.
- The DOW number's first two digits are the county (27 = Hennepin); joins to parcels only by point.
