# CourtListener Bulk Data (Free Law Project)

Created: 2026-12-07 · Last updated: 2026-12-07

CourtListener, run by the non-profit Free Law Project, publishes its whole case-law database as quarterly CSV
snapshots in a public S3 bucket, among them dockets and opinions of the U.S. District Court for the District of
Minnesota and the Minnesota Supreme Court and Court of Appeals. This is the one free court source MNdex may use
(HARD RULE 2 and 6: never the state court sites). Registry entry: `courtlistener`.

## Terms

- Bulk files ([bulk data page](https://wiki.free.law/c/courtlistener/help/api/bulk-data/bulk-legal-data)): "Our
  bulk data files are free of known copyright restrictions." with a CC Public Domain Mark 1.0 badge.
- [Terms of Service](https://www.courtlistener.com/terms/) (last modified 2026-08-05, read in a browser; plain
  HTTP clients get a CloudFront 403):
  - FCRA: "you agree that you will not use Courtlistener.com and any information derived therefrom: (1) as a factor
    in establishing an individual's eligibility for credit, insurance, employment, government benefits, housing, or
    any other FCRA purpose ... (2) to generate a "consumer report" ... and (3) in any manner that could result in
    Free Law becoming subject to FCRA." MNdex court results must carry this limit (DATA DESIGN 10).
  - API: "Do not share, resell, pool, or transfer your account credentials, API tokens, or OAuth access tokens. If
    you need access for a product or a team, talk to us about a commercial agreement."
  - "Attribute honestly. If you republish or display our data, do not present it in a way that suggests Free Law
    Project produced, endorsed, or verified an AI-generated analysis of it."
  - No clause forbids bots or scraping; the privacy policy mentions an "anti-crawling challenge".
- `robots.txt`: CloudFront 403 to plain HTTP clients; not read.
- REST API v4 ([overview](https://wiki.free.law/c/courtlistener/help/api/rest/v4/overview)): needs a token (an
  unauthenticated search answered 401 `Authentication credentials were not provided.`); "By default,
  authenticated users may make up to 5 requests per minute, 50 requests per hour, and 125 requests per day."

Result: the bulk files are `cost_model: free`, `automation_allowed: yes`. The API is out of scope for MNdex: a
product needs a commercial agreement (price unknown). `docs/access-options.md` has both.

## Files

`https://com-courtlistener-storage.s3-us-west-2.amazonaws.com/bulk-data/<type>-<YYYY-MM-DD>.csv.bz2`, regenerated
"quarterly on the last day of March, June, September, and December beginning at 3AM PST". Each file is a full
snapshot of one PostgreSQL table for every court ("snapshots, not deltas"), bzip2-compressed CSV with a header row.
The S3 listing (`?list-type=2&prefix=bulk-data/`) stops at early 2025 files, but newer keys answer `HEAD`.

| File (2026-09-30)                        | Size       | Use                                         |
| ---------------------------------------- | ---------- | ------------------------------------------- |
| `courts-2026-09-30.csv.bz2`              | 81 KB      | Court ids and names                         |
| `dockets-2026-09-30.csv.bz2`             | 5.14 GB    | Every docket: case name, number, dates, judge |
| `opinion-clusters-2026-09-30.csv.bz2`    | 2.47 GB    | Every decision: case name, date, judges, docket id |
| `opinions-*`, `citation-map-*`, `people-db-*`, `financial-disclosure*` | not measured | Opinion text, citations, judges |

Columns come from `scripts/make_bulk_data.sh` in the CourtListener repository (checked 2026-12-07):

- Dockets (54): `id`, `date_created`, `date_modified`, `source`, `appeal_from_str`, `assigned_to_str`,
  `referred_to_str`, `panel_str`, `date_filed`, `date_terminated`, `date_last_filing`, `case_name_short`,
  `case_name`, `case_name_full`, `slug`, `docket_number`, `docket_number_core`, `pacer_case_id`, `cause`,
  `nature_of_suit`, `jury_demand`, `jurisdiction_type`, `court_id`, `assigned_to_id`, `referred_to_id`,
  `parent_docket_id`, `docket_number_raw`, `docket_number_source` and other date, archive and federal-number fields.
- Opinion clusters (37): `id`, `judges`, `date_filed`, `case_name`, `case_name_full`, `attorneys`, `disposition`,
  `precedential_status`, `citation_count`, `docket_id` and others.
- Courts (20): `id`, `short_name`, `full_name`, `citation_string`, `jurisdiction`, `url`, `start_date`,
  `end_date`, `parent_court_id` and others.

Dockets carry no party table: party names appear only inside `case_name` and `case_name_full` (the v4 docs: "The
response you get will not list the docket entries, parties, or attorneys for the docket."). The Minnesota court
ids are expected to be `mnd`, `mnb`, `minn` and `minnctapp`, but were not checked: the courts file must be
decompressed first.

## Why it is not built

- A Worker's `DecompressionStream` reads gzip and deflate, not bzip2, and MNdex has no bzip2 library.
- Minnesota is a small slice of all-courts files of 5.14 GB and 2.47 GB. Reading them takes many hourly ticks
  that resume mid-stream; bzip2 blocks start at bit offsets, so a resumable reader must carry the decoder state
  or find block boundaries by their 48-bit magic number.
- No sample was decompressed in discovery (the session cannot run `bzip2`), so `fixtures/courtlistener.json` is
  built from the column lists above.

`status: needs-human`: the owner either approves a bzip2 library and a resumable reader that keeps only the
Minnesota court ids, or runs a quarterly script outside the Worker that filters the files to Minnesota and loads
them into D1.

## Size estimate (not measured)

Minnesota dockets and clusters are a small share of the national files; the row count is unknown until the
files are filtered once.

## Join keys

- Case: `court_id` plus `docket_number` (federal numbers like `0:26-cv-09999`); a cluster joins its docket by
  `docket_id`.
- People and businesses: names inside `case_name_full` only, matched by `name_norm` as possible matches; there is no
  shared identifier with any other source.
- Judges: `assigned_to_id` to the people database.

## Quirks

- Several files from 2023 to 2024 are 14-byte placeholders (failed runs); check the size before reading.
- "the files are not a perfectly consistent snapshot" (bulk data page).
