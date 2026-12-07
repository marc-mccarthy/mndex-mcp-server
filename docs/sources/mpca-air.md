# MPCA air quality (AQI observations and forecasts through AirNow)

Created: 2026-12-07 · Last updated: 2026-12-07

The Minnesota Pollution Control Agency (MPCA) reports hourly air quality and issues daily AQI forecasts for 17
Minnesota reporting areas. Its own pages (`pca.state.mn.us`) answer scripts with a Radware hCaptcha challenge, the
same as MDE's, so the readable route is EPA AirNow's public file products, which carry MPCA's values and forecast
text unchanged and name MPCA as the forecast source. Registry entry: `mpca-air`.

Result: `cost_model: free`, `automation_allowed: unclear`, `status: verified`, priority 2, live.

## Endpoints

| Endpoint | Notes |
| -------- | ----- |
| `https://files.airnowtech.org/airnow/today/reportingarea.dat` | Every U.S. reporting area, pipe-delimited, no header, no key. 960 KB on 2026-12-07, about 154 Minnesota rows. S3 behind CloudFront, `ETag` and `Last-Modified` (rewritten several times an hour), `Cache-Control: no-cache`. |
| `https://www.pca.state.mn.us/air/current-air-quality` | MPCA's page; curl and headless Chrome both got the Radware challenge (`validate.perfdrive.com`, hCaptcha), so nothing was read. `captures/mpca-air/endpoints.json` records it. |

Not found: `HourlyAQObs_<YYYYMMDDHH>.dat` under `/airnow/today/` and `/airnow/<yyyy>/<yyyymmdd>/` both returned 404
for 2026120711; the per-monitor files need the AirNow API instead (better route).

Samples: `reportingarea-mn.dat` (the Minnesota rows of one copy), `airnow-data-use-guidelines.pdf`, `robots.txt`
(pca.state.mn.us). Fixture: `fixtures/mpca-air.json` (`reportingarea_dat_lines`, with one non-Minnesota row to
filter out).

## Fields

`reportingarea.dat`, 17 pipe-separated fields per row (AirNow file products docs):

1. issue date (`MM/DD/YY`), 2. valid date, 3. valid time (`H:MM`, empty for daily rows), 4. time zone (`CST`),
5. record sequence (days from the issue date: `-1` yesterday, `0` today, `1`–`4` forecast days), 6. data type
(`Y` yesterday's daily AQI, `O` current hourly observation, `F` forecast), 7. primary pollutant flag (`Y`/`N`),
8. reporting area name, 9. state (`MN`), 10. latitude, 11. longitude, 12. parameter (`PM2.5`, `OZONE`), 13. AQI value
(empty on forecasts that give only a category), 14. AQI category (`Good`, `Moderate`, ...), 15. action day
(`Yes`/`No`, an air quality alert), 16. forecast discussion (MPCA's text, repeated on each forecast row), 17. forecast
source (`Minnesota Pollution Control Agency`).

Minnesota reporting areas (2026-12-07): Central Minnesota, Duluth Area, East Central Minnesota, Minnesota Arrowhead,
Mississippi River Valley, North Central Minnesota, Northern Twin Cities Metro, Northwestern Minnesota, Red River
Valley North, Red River Valley South, Rochester Area, South Central Minnesota, Southern Twin Cities Metro,
Southwestern Minnesota, St. Cloud Area, Twin Cities, West Central Minnesota.

## Terms

- pca.state.mn.us robots.txt: `User-agent: *` with only Drupal admin and user paths disallowed; the pages are behind
  a bot challenge anyway.
- AirNow Data Exchange Guidelines (August 2025, `docs.airnowapi.org/docs/DataUseGuidelines.pdf`), which apply to
  AirNow.gov, AirNow-Tech and the AirNow API:
  - "AirNow observational data are not fully verified or validated; these data are subject to change and should be
    considered preliminary."
  - "Credit should first be given to the appropriate source—federal, state, local, and tribal air quality agencies
    and the EPA AirNow program".
  - "Air quality data, forecast values, and advisory statements should not be altered in any way and should be
    disseminated as received."
  - "If observational data are used for analyses, displayed on web pages, or used for other programs or products,
    the analysis results, displays, or products must indicate that these data are preliminary."
  - "That publications, analyses, products, and/or derived information rely on these data must be made known to the
    relevant federal, state, local, and tribal air quality agencies and the EPA AirNow program."
  - "Please return this completed form via email to dmc@airnowtech.org. We agree to abide by the principles of the
    EPA AirNow Data Exchange Guidelines."
- No fee, key, rate limit or bot clause. `automation_allowed: unclear` because the guidelines ask users to return a
  signed form and tell MPCA and AirNow that a product relies on the data; that is the owner's step
  (docs/access-options.md).

## Join keys

Reporting area name and point (lat/long); a city or county maps to the nearest reporting area by distance. No
shared id with other sources.

## Notes

- Live (DATA DESIGN 1): the file changes several times an hour. A tool fetches it with `If-None-Match`, keeps the
  `MN` rows and caches the parsed answer in `live_cache` for about 15 minutes (the file is under 1 MB).
- A tool must show values and forecast text unchanged, credit "Minnesota Pollution Control Agency and EPA AirNow",
  and label observations as preliminary.
- Better route: the AirNow API (free key, `https://docs.airnowapi.org/account/request/`) gives per-monitor hourly
  observations and forecasts by zip code or lat/long; validated history is EPA's AQS.
