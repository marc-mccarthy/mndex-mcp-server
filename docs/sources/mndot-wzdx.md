# MnDOT Work Zone Data Exchange Feed

Created: 2026-12-07 · Last updated: 2026-12-07

MnDOT publishes its work zones in the USDOT Work Zone Data Exchange (WZDx) 4.0 format, linked with no login from
its CARS feed hub. Registry entry: `mndot-wzdx`.

Result: `cost_model: free`, `automation_allowed: yes`, `status: verified`, priority 1, live.

## Endpoints

| Endpoint | Notes |
| -------- | ----- |
| `https://mn.carsprogram.org/carsapi_v1/api/wzdx` | GeoJSON `FeatureCollection`, every work zone statewide (123 on 2026-12-07, 204 KB). No filters or paging. |
| `https://mn.carsprogram.org/carsapi_v1/console/#/` | The CARS API console (not explored). |
| `https://mn.carsprogram.org/hub/index.jsf` | The MnDOT feed hub that links both. |

Sample: `samples/mndot-wzdx/wzdx-head.json` (three work zones). Fixture: `fixtures/mndot-wzdx.json`.

## Fields

`road_event_feed_info`: `publisher`, `contact_name`, `contact_email`, `update_frequency` (60 s), `update_date`,
`version` (`4.0`), `license`, `data_sources`.

`features[]`: `id` (`CARSx-<n>-<part>`), `geometry` (`MultiPoint`), `bbox` (`[minLat, minLon, maxLat, maxLon]`), and
`properties`: `core_details` (`data_source_id`, `event_type` `work-zone`, `road_names`, `direction`, `description`
such as `Utility Work`, `update_date`), `beginning_milepost`, `ending_milepost`, `beginning_accuracy`,
`ending_accuracy`, `start_date`, `end_date`, `start_date_accuracy`, `end_date_accuracy`, `event_status`
(`pending`, `active`, ...), `vehicle_impact`, `location_method`, `types_of_work` (`type_name`).

There is no county or city field; filter by point.

## Terms

The feed header: `"license":"https://creativecommons.org/publicdomain/zero/1.0/"` (CC0 1.0, public domain). The hub
says "This service is provided by the Minnesota Department of Transportation." `mn.carsprogram.org/robots.txt`
returns 404.

## Notes

- Live: the feed updates every minute and is small, so a tool fetches it, filters by road, status, dates or point,
  and caches the answer in `live_cache`.
