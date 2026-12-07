# Minnesota 511 Traveler Information

Created: 2026-12-07 · Last updated: 2026-12-07

MnDOT's 511 map (511mn.org, run on Castle Rock ITS's CARS platform) shows winter road conditions, closures,
crashes, construction, maintenance, weight and length limits, cameras and plows. The app reads JSON from
`api-511x-mn.carsprogram.org`. Registry entry: `mndot-511`.

Result: `cost_model: free`, `automation_allowed: unclear`, `status: verified`, priority 1, live.

## Endpoints

| Endpoint | Notes |
| -------- | ----- |
| `https://api-511x-mn.carsprogram.org/events/map-features` | Every active event statewide as GeoJSON (681 features, 5.4 MB on 2026-12-07). No filters or paging seen. `Cache-Control: public, max-age=30`, weak ETag. |
| `https://api-511x-mn.carsprogram.org/cameras/map-features`, `custom/map-features` | Cameras and custom map layers. |
| `https://api-511x-mn.carsprogram.org/cms/messages/status/ACTIVE`, `cms/campaigns/...`, `cms/floodgates/...`, `cms/webAppOnlyFloodgates/...` | Site banners and statewide messages. |
| `https://api-511x-mn.carsprogram.org/locations/popular-routes`, `locations/popular-areas`, `rest-areas`, `rwis`, `signs`, `avl`, `commercial` | Named in `https://new.511mn.org/configs/main.json`; not sampled. |
| `https://mn.carsprogram.org/hub/data/feu-t.xml`, `feu-g.xml`, `feu-m.xml`, `feu-w.xml` | The official CARS XML feeds: `401` without a login. |

Sample: `samples/mndot-511/events-map-features-head.json` (three events). Fixture: `fixtures/mndot-511.json`
(`features`).

## Fields

`features[].properties`: `id` (`MNSEG-` road condition segment, `MNCARS-` incident or work), `eventType`, `title`,
`tooltip`, `description` (HTML), `route`, `agency`, `priority` (lower is more severe), `active`, `verified`,
`updated` (ms), `fromTo`, `detours`, and `eventReport`: `eventDescription` (`descriptionHeader`,
`descriptionBrief`, `descriptionFull` HTML, `headlinePhrase` such as `Normal Driving Conditions`, `Crash`,
`Entrance Ramp Closed`, `locationDescription`), `headlinePhrase` (`category`, `code`), `bounds`, `location` (a JSON
string: `fipsCode` 27, `routeDesignator`, `primaryPoint` and `secondaryPoint` lat/lon and linear reference,
`linkDirection`), `beginTime`, `endTime`, `updateTime`, `laneImpacts`, `scheduleOccurrences`, `quantities`.
Geometry is a `LineString` or `Point`.

Event headlines on 2026-12-07: 253 `Normal Driving Conditions`, 177 `Some Risk Of Frost On The Roadway`, 19
`Construction Work`, 18 `Road Maintenance Operations`, 9 `Gross Weight Limit In Effect`, 7 `Length Limit In
Effect`, and a few crashes, ramp closures and ice or snow reports.

## Terms

- 511mn.org has no robots.txt (any path returns the app) and its help and about pages render in JavaScript with no
  server text; no terms of use were found. `api-511x-mn.carsprogram.org/robots.txt` returns `{"healthy":true}`.
- MnDOT feed hub (`https://mn.carsprogram.org/hub/index.jsf`): "This service is provided by the Minnesota
  Department of Transportation." "For more information, or to obtain access to the data provided by this service,
  please visit https://www.castlerockits.com/xml-data-feeds." That page: the XML feeds "will be available once you
  request access via the CARS XML Feed Request Form" and a login. No price is stated.
- castlerockits.com's own terms ban "using any robot, spider, or other automatic device ... to access the Website",
  but they cover castlerockits.com, not 511mn.org or its API.
- `www.dot.state.mn.us/disclaimer.html` returned 404.

## Notes

- Live (DATA DESIGN 1): conditions change by the minute. A tool fetches the whole list, filters by route, words or
  point (`location.fipsCode` is the state's, 27, so a county filter needs the point), and caches its answer in `live_cache`
  for a few minutes. The full response (5.4 MB) is too big to cache as one D1 row.
- The official XML feeds are the better route once the owner requests a login.
