# Legistar meetings (City of Saint Paul and Dakota County)

Created: 2026-12-10 · Last updated: 2026-12-10

Saint Paul and Dakota County publish their public bodies' meetings (City Council, Legislative Hearings, Board of
Commissioners, committees of the whole and others) in Granicus Legistar. The Legistar Web API at
`https://webapi.legistar.com/v1/<client>/` answers the same public items as the clients' InSite pages
(`stpaul.legistar.com`, `dakota.legistar.com`) as JSON, with no login. Registry entry: `legistar-meetings`.

## Clients

Probed 2026-12-10:

| Client | Agency | `/events` | `/bodies` |
| ------ | ------ | --------- | --------- |
| `stpaul` | City of Saint Paul (Ramsey County, 27123) | 200 | 200 (18 bodies) |
| `dakota` | Dakota County (27037) | 200 | 403 |
| `hennepin` | Hennepin County | 403 | 403 |
| `ramseycounty` | Ramsey County | 403 | 403 |

Hennepin and Ramsey answer an Akamai "Access Denied" page, so they are left out (HARD RULE 2: no bot-check
workarounds). During Part 3 discovery (docs/progress.md) `stpaul` answered the same 403, and a later retry got 500
from every client ("establishing a connection to SQL Server"); the InSite pages (`/Calendar.aspx`) still answer 403.

## Terms

- `webapi.legistar.com/robots.txt` answers 404: no robots rules.
- The API's [Examples page](https://webapi.legistar.com/Home/Examples): "Some clients require use of an API
  Token." "Items returned to GET requests are limited to those items marked as public and available for view on
  InSite." "Limiting queries by paging and filtering will reduce both the load on the server and the time needed to
  return the requested data." "Note that queries replies are limited to 1000 responses." No terms of use, no
  clause on bots, reuse or commercial use, and no fee or plan.
- `stpaul` and `dakota` answer read-only GETs with no token.

- The API sits behind an Akamai edge. Hennepin and Ramsey always get its "Access Denied" 403; on 2026-12-10, after
  about a dozen requests from this machine in an hour (each a few seconds apart), every request got it, `stpaul`
  and `dakota` included, so it limits or blocks repeat clients. HARD RULE 2: no workaround.

Result: `automation_allowed: unclear` (a public read API with no restriction stated, but an edge that blocks repeat
clients), `better_route`: an API token or allowlist for MNdex from each client, `cost_model: free`,
`status: verified`. Meeting agendas and minutes are public under Minn. Stat. § 13D.01, subd. 6.

## Endpoints

| Endpoint | Use |
| --- | --- |
| `GET /v1/<client>/events?$filter=EventDate ge datetime'<from>' and EventDate lt datetime'<to>'&$orderby=EventDate,EventId` | Meetings in a date window (OData filter); at most 1,000 a reply |
| `GET /v1/<client>/events/<EventId>?EventItems=true` | One meeting with its agenda items (not read) |
| `GET /v1/<client>/bodies` | Public bodies (not needed: each event names its body) |

## Fields

Event: `EventId` (integer, unique per client), `EventLastModifiedUtc`, `EventBodyId`, `EventBodyName`,
`EventDate` (`2026-12-01T00:00:00`, the meeting day), `EventTime` (`1:30 PM`), `EventLocation`,
`EventAgendaStatusName` and `EventMinutesStatusName` (`Final`, `Draft`), `EventAgendaFile` and `EventMinutesFile`
(PDF URLs or null), `EventComment` (free text: `CANCELED`, `BUDGET AND LEVY PUBLIC HEARING`, or null),
`EventVideoPath`, `EventInSiteURL` (the meeting's InSite page).

Mapping to `meetings`: record id `<client>/<EventId>`; `agency_id` `city-saint-paul` or `county-dakota`; `body`
from `EventBodyName`; `meeting_date` from `EventDate`; `meeting_time_text` from `EventTime`; `title` from
`EventComment` (`CANCELED`, a hearing name, or a note such as "Councilmembers may be participating remotely."); `location`, `agenda_url`, `minutes_url`, `detail_url` (InSite page) and `media_url` (video);
`county_fips` and `city_name` (Saint Paul) per client; `source_as_of` from `EventLastModifiedUtc`, which carries no zone
but is UTC, so a `Z` is added.

## Size and freshness (2026-12-10)

- Saint Paul: 19 events from 2026-12-01 to 2027-01-14 across 9 bodies; every one had a time and a location, 15 an
  agenda PDF. About 170 a year.
- Dakota County: 8 events in the same window across 6 bodies. About 70 a year.
- Agendas appear days before a meeting; minutes are added to the same event weeks later.

## Ingestion

`src/ingest/legistar-meetings.ts`, daily: per client, one request for the events from 30 days back (365 on the first
load) to 180 days ahead, upserted by record id (`content_hash` over the stored columns, so added minutes or a
`CANCELED` comment move `changed_at`). A stored event of that window the reply no longer lists is marked removed,
and restored if it comes back; events outside the window are left alone. A reply of 1,000 events, the API's limit,
fails the run rather than miss events, and so does an empty reply: both clients meet weekly, so an empty 210-day
window means a bad answer, and removing on it would hide every meeting. A 403 fails the run, which waits 6 hours. The cursor names the next client when the budget runs out.

## Join keys

None beyond agency and date: an event names no parcel, license or business.

## Quirks

- `EventDate` carries the day only; the time is text in `EventTime`.
- A cancelled meeting stays listed with `EventComment` `CANCELED`; it is stored with that title.
