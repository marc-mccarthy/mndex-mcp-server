# Metro Transit NexTrip and GTFS

Created: 2026-12-07 · Last updated: 2026-12-07

Metro Transit (Metropolitan Council) publishes real-time departures through its NexTrip API and its schedule as a
GTFS file, both with no key. Registry entry: `metro-transit`.

Result: `cost_model: free`, `automation_allowed: unclear`, `status: verified`, priority 2, live.

## Endpoints

NexTrip v2, base `https://svc.metrotransit.org`, JSON, no key (OpenAPI: `/swagger/docs/v2/nextrip`, saved as
`samples/metro-transit/nextrip-v2-openapi.json`; the spec calls it "beta, subject to change").

| Endpoint | Notes |
| -------- | ----- |
| `GET /nextrip/{stop_id}` | `stops` (id, lat/long, description), `alerts`, `departures` (25 for Union Depot) |
| `GET /nextrip/{route_id}/{direction_id}/{place_code}` | Departures for a route, direction and timepoint |
| `GET /nextrip/routes`, `/nextrip/agencies`, `/nextrip/directions/{route_id}`, `/nextrip/stops/{route_id}/{direction_id}` | Lookups: 144 routes, 9 agencies on 2026-12-07 |
| `GET /nextrip/stopid/{street}` | Stops by street name |
| `GET /nextrip/vehicles/{route_id}`, `/nextrip/shape/{route_id}` | Vehicle positions, route shape |
| `/swagger/docs/v1/alerts`, `/swagger/docs/v1/tripplanner`, `/swagger/docs/v1/schedule` | Specs of the other APIs (not explored) |
| `GET https://svc.metrotransit.org/mtgtfs/gtfs.zip` | GTFS schedule, 15.2 MB, `Last-Modified` and `ETag` |
| `https://arcgis.metc.state.mn.us/data2/rest/services/transportation/Transit_Stops/FeatureServer/0` | Metro Transit Stops on the Commons (public domain) |

Samples: `nextrip-stop-56026.json` (Union Depot), `nextrip-routes.json`, `nextrip-v2-openapi.json`. Fixture:
`fixtures/metro-transit.json` (`routes`, `departures`).

## Fields

Departure: `actual` (true when real time, else scheduled), `trip_id`, `stop_id`, `departure_text` (`6:11` or
`3 Min`), `departure_time` (epoch seconds), `description` (destination), `route_id`, `route_short_name`,
`direction_id`, `direction_text` (`WB`), `agency_id`, `schedule_relationship`. Route: `route_id`, `agency_id`,
`route_label`. Agencies: Metro Transit, Metro Transit/Met Council, Met Council, Minnesota Valley, Maple Grove,
Plymouth, SouthWest Transit, Airport (MAC), University of Minnesota.

## Terms

- `svc.metrotransit.org` (the feed page) has no license, terms, key or rate limit. It says "We recommend checking
  for a new feed daily." and "Metro Transit's GTFS-realtime feeds are refreshed every 5 seconds."
  `www.metrotransit.org/developers` returned 404.
- The Metropolitan Council's transit layers on the Minnesota Geospatial Commons (Metro Transit Stops, Routes,
  Patterns, Shelters) state: "None. This dataset is public domain under the Minnesota Government Data Practices Act
  (Minnesota Statutes Chapter 13)."

## Notes

- Live (DATA DESIGN 1, real-time transit): a departures tool calls `/nextrip/{stop_id}` and caches the answer for
  about 30 seconds; route and stop lookups cache for a day.
