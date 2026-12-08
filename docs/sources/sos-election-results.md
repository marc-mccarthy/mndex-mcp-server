# Secretary of State Election Results and Polling Places

Created: 2026-12-07 · Last updated: 2026-12-07

The Minnesota Secretary of State (SOS) publishes election night and canvassed results on
`electionresults.sos.mn.gov` and, as plain semicolon-delimited "media" files, on
`electionresultsfiles.sos.mn.gov/<YYYYMMDD>/<file>.txt`. Polling places are in the Voting Information Portal
(`pollfinder.sos.mn.gov`). Registry entry: `sos-election-results`. Status: needs-human.

## Terms

The SOS [Web Site Terms and Conditions of Use](https://www.sos.mn.gov/about-the-office/about-the-office/web-site-terms-and-conditions-of-use)
(quoted in `docs/sources/sos-business-data.md`, not re-fetched): "data scraping and data collection by Users,
either with or without the use of 'bots' ... is strictly prohibited", and headless, programmatic or automated
browsers "will be blocked unless an exemption is arranged". The results host has no terms of its own and no
robots.txt (`/robots.txt` redirects to `/NotFound`); the files host answers 404 for robots.txt.

DECISION (docs/progress.md): the results files are an SOS publication, so the SOS terms are taken to cover them.
`automation_allowed: no`, `status: needs-human`; nothing more is fetched. The owner should ask the SOS for the
exemption the terms name, for the media files in particular, which exist for automated download by news media.

## What discovery fetched

On 2026-12-07, before the terms were checked: `electionresults.sos.mn.gov/` (200 once, then a Radware
`validate.perfdrive.com` challenge), `pollfinder.sos.mn.gov/` (an Angular app shell with the same Radware script),
and 2026-11-03 general election files from `electionresultsfiles.sos.mn.gov` with no challenge. Saved in
`samples/sos-election-results/`: whole `ussenate`, `ushouse`, `Governor` and `judicial` files and the first 6 KB of
the others, plus response headers.

## Files (2026-11-03 general election)

| File | Bytes | Holds |
| ---- | ----- | ----- |
| `ussenate.txt` | 399 | U.S. Senate, statewide totals |
| `ushouse.txt` | 2,318 | U.S. House, by district |
| `Governor.txt` | 397 | Governor and Lt Governor |
| `stsenate.txt` | 17,160 | State Senate (also other statewide offices; first 6 KB read) |
| `LegislativeByDistrict.txt` | 36,156 | State Representative, by district |
| `cntyRaces.txt` | 129,970 | County offices, by county |
| `local.txt` | 818,549 | City, township, school and special district offices and questions |
| `judicial.txt` | 1,321 | Supreme Court, Court of Appeals |
| `allracesbyprecinct.txt` | 28,131,376 | Every race, by precinct |
| `pctstats.txt` | 206,127 | One row per precinct (registration and turnout counts) |

`amendments.txt`, `sthouse.txt`, `SDRaces.txt` and `stateWide.txt` answered 404 for this election, and the folder
listing (`/20261103/`) 403. Files carry `Last-Modified` (2026-11-24, after the canvass) and `ETag`.

## Fields

Results rows, 16 fields split on `;`, read from the samples:

| # | Example | Meaning |
| - | ------- | ------- |
| 1 | `MN` | state |
| 2 | `01` | county id (empty on statewide and district files) |
| 3 | `0005` | precinct id (precinct file only) |
| 4 | `0102` | office id |
| 5 | `U.S. Senator` | office name |
| 6 | `1A`, `01`, `00136` | district or local unit |
| 7 | `0403` | candidate order code; `9901` is write-in |
| 8 | `Peggy Flanagan` | candidate name |
| 9, 10 | empty | empty in every sample row; not identified |
| 11 | `DFL`, `R`, `NP`, `WI` | party |
| 12, 13 | `4105;4105` | precincts reporting, precincts total |
| 14 | `1521835` | votes |
| 15 | `53.72` | percent |
| 16 | `2832868` | total votes for the office |

`pctstats.txt` rows have 12 fields (state, county, precinct id, precinct name, then eight counts); the counts'
meanings are in the SOS media file layout, which was not read because sos.mn.gov blocks automated clients.

Elections data must keep the source's as-of time (HARD RULE 7): `Last-Modified` per file.
