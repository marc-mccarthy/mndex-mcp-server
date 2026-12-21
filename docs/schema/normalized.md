# Normalized Schema

Created: 2026-12-06 · Last updated: 2026-12-10

The D1 tables that ingestion (`src/ingest/<id>.ts`) writes and the MCP tools read. Part 1 and Part 2 tables are
defined here, and Part 3's meetings and live sources. Source details are in `docs/sources/<id>.md`, and each
source's registry entry (`sources/registry.yaml`) gives its schedule and incremental strategy. Migrations in
`migrations/` must match this file.

## Conventions

- Every Part 1 and Part 2 source is `access_mode: stored`: each one is a bulk file, a page, or feeds a join,
  people_index or an alert (the Part 2 ArcGIS layers, `mpca-wimn`, `minneapolis-licenses` and
  `mngeo-health-facilities`, have query APIs but feed name and parcel joins).
- Part 3 stores only meetings (`civicplus-agendas`, `leg-schedule`, `legistar-meetings`, `state-register` Official Notices). Its other
  verified sources are `access_mode: live` (ArcGIS `/query`, the 511 and WZDx feeds, NexTrip, AirNow's file): no
  table, the tool fetches at call time and keeps the answer in live_cache (DATA DESIGN 8).
- Timestamps are ISO 8601 text in UTC (`2026-12-06T15:00:00Z`); date-only values are `YYYY-MM-DD`. Central-time
  source values are converted to UTC. When a source gives a date only as prose, the parsed value goes in the
  typed column and the original text in a `*_text` column, so a bad parse never loses data.
- Money is integer cents in `*_cents` columns.
- `name_norm` (`normalizeName` in `src/ingest/normalize.ts`): uppercase, `&` to `AND`, punctuation removed, spaces
  collapsed, single letters that open a name joined (`C. S.` and `C.S.` both give `CS`; a middle initial stays apart), a leading `THE` and a trailing `THE`
  (from `SNELLING CO, THE`) dropped, and trailing business suffixes (`LLC`, `INC`, `CO`, `CORP`, `COMPANY`,
  `CORPORATION`, `LTD`, `LLP`, each with an `AND` before it) dropped until none is left. `The Snelling Company` and
  `SNELLING CO, THE` both give `SNELLING`. Used for every name match.
- Place names (`normalizePlace`): uppercase, periods and commas removed, spaces collapsed, and the word `ST` as
  `SAINT`, so `St. Paul`, `St Paul` and `Saint Paul` all give `SAINT PAUL`. For city and county names.
- `address_norm` (`normalizeAddress`): uppercase, street type and direction abbreviated to USPS forms (`AVENUE` to
  `AVE`, `NORTH` to `N`, `LANE`/`LA` to `LN`), the unit dropped (`# 140`, `Suite #200`, `Apt 3`, `2nd Fl`), then `|` and the city as a place name
  (`10390 RANIER LN N|MAPLE GROVE`). The unit is everything from a `#` with words before it, or from the third word
  on: a unit word (`APT`, `APARTMENT`, `UNIT`, `STE`, `SUITE`, `FL`, `FLR`, `FLOOR`, `RM`, `ROOM`, `BLDG`, `LOT`,
  `SPC`, `TRLR`) followed by a value that is not a street type (`UNIT 2`, not `UNIT ST`), or an ordinal floor
  (`2ND FL`). Sources that give a street only (LOGIS, Blaine) take the city from the source.
- When these rules change, `src/ingest/renormalize.ts` brings stored `*_norm` columns (and contractor-name watch items)
  up to date after each ingest tick, in pages, with what is left of the tick's budget (`normalize_state` keeps its
  place). It sets only the `*_norm` columns. Loaders hash their `*_norm` columns, so a normalization change moves
  `changed_at` once on each row's next rewrite; ship one before customers have watch items, or with a plan for them.
- `state_pin` is `<5-digit county FIPS>-<county PIN>` (`27053-1511922120055`), as open-parcels and metrogis-parcels
  publish it. A source that gives only a county PIN gets its county's FIPS prefix.
- Status values are lowercase enums, with the source's own value kept in `status_raw`.
- Names, addresses and other people data are stored exactly as published (HARD RULE 6), with source and as-of date.

## Provenance (every stored table)

| Column             | Type | Meaning                                                                    |
| ------------------ | ---- | -------------------------------------------------------------------------- |
| `source_id`        | text | Registry id                                                                |
| `source_record_id` | text | The source's own key (per-source table below)                              |
| `fetched_at`       | text | When ingestion last read the row                                           |
| `source_as_of`     | text | The source's own date for the data (export date, issue date, file date)    |
| `content_hash`     | text | First 16 hex characters of SHA-256 over the normalized row, provenance excluded |
| `first_seen_at`    | text | Set on insert, never changed                                               |
| `changed_at`       | text | Set on insert and whenever `content_hash` differs                          |
| `removed_at`       | text | Set when a full-refresh source drops the row; cleared if it comes back     |

`UNIQUE (source_id, source_record_id)`, an index on `changed_at` and one on `first_seen_at`. Upserts compare
`content_hash`, so a rerun writes nothing. Normal queries add `removed_at IS NULL`. Child tables (`*_contacts`,
`*_bidders`, `*_violations`) carry `source_id` and their parent's id and are replaced with the parent when its
hash changes.

## Tables

Sizes are planning estimates: rows today, bytes per row including indexes, total.

### agencies

Who publishes or owns a record: `agency_id` (slug, `city-maple-grove`), `name`, `level` (state, county, city,
district, regional), `county_fips`, `city_name`. Seeded from the registry; about 200 rows, under 1 MB. Not a
source table, so no provenance.

### parcels

One row per `state_pin`.

| Columns | Notes |
| ------- | ----- |
| `state_pin` (unique), `county_pin`, `county_fips`, `county_name`, `city_name` | City is `ctu_name` |
| `address`, `address_norm`, `zip` | Built from the parsed address parts |
| `owner_name`, `owner_more`, `owner_address` | Address lines joined with `, ` |
| `taxpayer_name`, `taxpayer_address` | `tax_name`, `tax_add_l1`-`l4` |
| `emv_land_cents`, `emv_bldg_cents`, `emv_total_cents`, `total_tax_cents`, `tax_year`, `homestead` | |
| `use_class`, `dwell_type`, `year_built`, `fin_sq_ft`, `num_units`, `acres` | `useclass1`; `acres_deed`, else `acres_poly` |
| `sale_date`, `sale_value_cents` | Latest sale; dates after the fetch date are dropped (Anoka 3010, Ramsey 2034) |
| `legal` (`abb_legal`), `plat_name`, `lot`, `block`, `school_dst` | |
| `lat`, `lon` | Centroid (`returnCentroid=true`, `outSR=4326`); polygons stay out of D1 |

Indexes: `address_norm`, `(county_fips, city_name)`. Owner search goes through people_index.
Size: about 2,720,000 rows (1,152,206 metro from metrogis-parcels, about 1,570,000 from open-parcels' other 53
counties), about 800 B, about 2.2 GB.

### parcel_sales

Sale history for property_profile: `state_pin`, `sale_date`, `sale_value_cents`, `source_id`, `source_as_of`.
`UNIQUE (state_pin, sale_date)`, since a null value would defeat a unique key over it; an upsert keeps the
latest non-null value. A parcel refresh inserts its sale when new; a one-time
backfill reads the metrogis year-end layers (`Parcel_Points_2021` to `_2025`). About 400,000 rows at 120 B,
about 50 MB, plus about 80,000 a year.

### licenses

One row per DLI `Lic_Number`.

| Columns | Notes |
| ------- | ----- |
| `license_number` (unique), `holder_kind` (`business`, `person`) | `Lic_Number`, `Bus_Pers` |
| `license_type`, `license_subtype` | |
| `name`, `dba_name`, `name_norm`, `dba_name_norm` | |
| `address`, `city`, `state`, `zip`, `phone`, `email` | As published, often empty |
| `status` (`issued`, `expired`, `terminated`, `revoked`, `suspended`), `status_raw` | `LICENSED` is `issued` |
| `original_date`, `expires_on` | `MM/DD/YYYY` parsed |
| `enforcement_action` (0/1), `renewal_in_progress` (0/1) | |

Indexes: `name_norm`, `dba_name_norm`, `(status, expires_on)`. About 282,600 rows at 450 B, about 130 MB.

### license_events

What license_changes reports: `license_number`, `event` (`added`, `status_changed`, `expiry_changed`,
`enforcement_flagged`, `removed`), `old_value`, `new_value`, `observed_at`. Written by the licenses upsert when a
row is new or its status, `expires_on` or `enforcement_action` differs; the first full load writes no events.
`observed_at` is when MNdex saw it, since the export carries no change date. Index on `observed_at`. Tens of
thousands a year, under 10 MB a year.

### opportunities

Open and past solicitations (bids, RFPs, RFQs, letters of interest).

| Columns | Notes |
| ------- | ----- |
| `agency_id`, `department` | Department from the title prefix or division where the source gives one |
| `title`, `description` | Description as text, HTML stripped |
| `solicitation_type` (`bid`, `rfp`, `rfq`, `rfi`, `loi`, `other`), `category` | Type from prefix or field |
| `agency_number` | The agency's own project, bid or event number |
| `questcdn_id`, `state_project_number` | Cross-source refs pulled from fields or text (QuestCDN number, MnDOT SP/SAP) |
| `status` (`open`, `closed`, `awarded`, `cancelled`, `unknown`), `status_raw` | |
| `posted_at`, `due_at`, `due_text`, `prebid_at` | |
| `city_name`, `county_fips` | Work location when given |
| `estimate_cents`, `contact` | Contact is a name, firm or office as published |
| `detail_url`, `documents` | `documents` is a JSON array of `{title, url}` |

Indexes: `due_at`, `(status, due_at)`, `agency_id`, `questcdn_id`. One project can appear in several sources
(a city page and the State Register); tools group rows sharing `questcdn_id` or `(agency_id, agency_number)`.
About 15,000 rows with history, about 3,000 new a year, at 2 KB, about 30 MB.

### contract_awards

| Columns | Notes |
| ------- | ----- |
| `agency_id`, `title`, `contract_number`, `state_project_number` | |
| `opportunity_source_record_id` | Set where the same source lists the bid (Connex, Maple Grove, Anoka, Eagan) |
| `awardee_name`, `awardee_name_norm`, `awardee_ref` | Ref is a vendor id where given (Connex `contractorId`, MnDOT bidder number) |
| `award_cents`, `awarded_on`, `bid_opened_on`, `award_text` | `award_text` keeps a parsed sentence (Eagan, Maple Grove, Anoka notes) |
| `contract_type`, `starts_on`, `ends_on` | Part 2 (state contracts): the SWIFT contract type and term; empty for bid awards |

Index: `awardee_name_norm`, `awarded_on`, `ends_on`. Part 1: about 7,500 rows (Connex 5,416; MnDOT about 1,750
since 2016), about 600 a year. Part 2 adds the state contracts: about 43,600 active in FY2027 and about 20,000 new
a year. About 51,000 rows at 450 B, about 25 MB, growing about 10 MB a year.

### award_bidders

Every bid read at an opening: `award_id` (or `opportunity_id` for a tabulation with no award), `rank`,
`bidder_name`, `bidder_name_norm`, `bidder_ref`, `bid_cents`. Index on `bidder_name_norm`. About 30,000 rows at
150 B, about 5 MB. MnDOT line items and unit prices are not stored (no Part 1 tool needs them).

### permits

| Columns | Notes |
| ------- | ----- |
| `permit_number`, `agency_id`, `city_name`, `county_fips` | Number as published; not unique across cities |
| `permit_type`, `sub_type`, `work_type`, `description` | |
| `status` (`applied`, `issued`, `finaled`, `expired`, `cancelled`, `other`), `status_raw` | |
| `applied_on`, `issued_on`, `finaled_on`, `expires_on`, `cancelled_on` | |
| `address`, `address_norm`, `county_pin`, `state_pin` | `state_pin` set from a PIN, else by `address_norm` match to parcels |
| `valuation_cents`, `fees_cents` | Contractor or city valuation; `valuation_kind` says which when a source has both |
| `contractor_name`, `contractor_name_norm`, `contractor_license_number` | Denormalized from permit_contacts for fast contractor queries |
| `detail_url` | |

Indexes: `state_pin`, `address_norm`, `contractor_name_norm`, `contractor_license_number`, `issued_on`,
`applied_on`, `(agency_id, issued_on)`. About 1,300,000 rows (measured sources plus one year of LOGIS), about 200,000 to
240,000 new a year, at 650 B, about 850 MB.

### permit_contacts

Every published party: `permit_id`, `role` (`owner`, `applicant`, `contractor`, `licensed_professional`,
`tenant`, `other`), `role_raw`, `name`, `name_norm`, `license_number` (as shown; a DLI number in Roseville),
`address`, `entity_ref` (EnerGov `GlobalEntityId`). Index on `name_norm`, `license_number`. About 2,000,000 rows
at 150 B, about 300 MB.

### inspections

One row per inspection: `facility_name`, `facility_name_norm`, `facility_license_ref` (city license number),
`address`, `address_norm`, `county_pin`, `state_pin`, `inspection_type`, `inspected_on`, `result`, `score`,
`violation_count`. Indexes: `state_pin`, `facility_name_norm`, `inspected_on`. About 7,500 rows (1,900 a year) at
500 B, about 4 MB.

### inspection_violations

`inspection_id`, `code_item`, `code_text`, `priority`, `points`, `status`, `comments`. About 39,000 rows at 700
B, about 27 MB.

### business_licenses (Part 2)

City and state licenses for a business or premises (liquor, rental, food, tobacco and other city licenses, trade
competency cards, licensed health facilities). DLI contractor licenses stay in `licenses`, because Part 1's
license_changes and lookup_license read that table by its unique DLI number.

| Columns | Notes |
| ------- | ----- |
| `license_number`, `agency_id`, `city_name`, `county_fips` | Number as published; not unique across sources (null for health facilities) |
| `category` (`liquor`, `rental`, `food`, `tobacco`, `trade_card`, `health_facility`, `other`), `license_type`, `license_subtype` | Category from the source layer or the type text |
| `name`, `name_norm`, `dba_name`, `dba_name_norm`, `entity_form` | Licensee or company, DBA; `entity_form` is the legal form where given (LLC, nonprofit corporation) |
| `status` (`active`, `pending`, `inactive`, `expired`, `cancelled`, `other`), `status_raw` | |
| `applied_on`, `issued_on`, `expires_on`, `source_changed_on` | `source_changed_on` is the source's own change date (Minneapolis liquor `lastUpdateDate`, AGED Change Date) |
| `address`, `address_norm`, `zip`, `county_pin`, `state_pin` | Premises address; `state_pin` from a PIN, else by `address_norm` |
| `tax_id`, `business_ref` | Minnesota tax ID (Saint Paul, often empty); the source's business id (Saint Paul `BusinessId`, AGED `iden`) |
| `units` | Licensed rental units |
| `details` | JSON of the source's other fields (endorsements, liquor type, rental tier and category, ward) |
| `detail_url` | |

Indexes: `name_norm`, `dba_name_norm`, `state_pin`, `address_norm`, `(category, issued_on)`, `(agency_id,
category)`, `(category, units, id)` (rental_licenses, most units first). About 77,000 rows (Minneapolis 24,143, Saint Paul 22,412, Cottage Grove 9,007, Shakopee 5,807, health
facilities 501, Maplewood, Roseville and Rochester not measured, and an estimated 15,000 statewide liquor licenses from
`age-liquor-licenses` once it is unblocked) at 700 B, about 55 MB.

### license_contacts (Part 2)

People and firms published on a business license: `business_license_id`, `role` (`owner`, `applicant`,
`officer`, `holder`, `administrator`, `other`: a rental manager or other contact, named in `role_raw`; added by
`migrations/0011_license_contacts_other.sql`), `role_raw`, `name`, `name_norm`, `address` (mailing address where published;
phone numbers and emails are never stored, DECISION 2026-12-07). Replaced with the parent when its hash changes.
Index on `name_norm`. About 110,000 rows (Minneapolis rental owners and applicants 46,640, Shakopee and Cottage Grove
license contacts about 30,000, Rochester rental owners and managers, AGED owners and officers, Saint Paul card holders, health facility administrators) at
200 B, about 22 MB.

### environmental_sites (Part 2)

One row per MPCA site.

| Columns | Notes |
| ------- | ----- |
| `site_id`, `name`, `name_norm`, `active` (0/1) | `site_id` as an integer text; `active_flag` `Y` is 1 |
| `address`, `address_norm`, `city_name`, `county_name`, `zip` | Street trimmed; city from `address_city` |
| `activity`, `activities`, `mpca_ids`, `program_codes`, `programs` | `*_list` fields as JSON arrays |
| `industry`, `institutional_control` (0/1) | NAICS title trimmed; `ic_flag` |
| `state_pin` | At write time, when exactly one live parcel has the site's `address_norm` |
| `lat`, `lon`, `detail_url` | `site_url` |

Indexes: `name_norm`, `address_norm`, `state_pin`, `(county_name, city_name)`. About 191,600 rows at 600 B, about
115 MB.

### payments (Part 2)

State payments to a payee: `payer_agency_id` (`state-mn` for the statewide by-payee report), `payee_name`,
`payee_name_norm`, `budget_year`, `amount_cents`. The by-payee report gives one total per payee and budget year,
with no agency, payee id, address or date. Index on `payee_name_norm`, `budget_year`. About 34,000 rows a year at
200 B, about 7 MB a year.

### court_cases (Part 2, waits for `courtlistener`)

One row per CourtListener docket in a Minnesota court: `court_id`, `docket_number`, `case_name`, `case_name_full`,
`nature_of_suit`, `cause`, `filed_on`, `terminated_on`, `last_filing_on`, `assigned_to`, `detail_url`
(`https://www.courtlistener.com/docket/<id>/<slug>/`). Results carry the notice in DATA DESIGN 10 and the FCRA limit.
No migration until the owner unblocks `courtlistener` (bzip2). Size not measured; planned at 300,000 rows at 1 KB,
about 300 MB.

### meetings (Part 3)

One row per public meeting or posted agenda. Stored, so alerts can report new agendas and hearings.

| Columns | Notes |
| ------- | ----- |
| `agency_id`, `body` | Government and public body (`Board of Commissioners`, `House Workforce ... Finance and Policy`) |
| `chamber` | `house`, `senate`, `joint` for `leg-schedule`; null elsewhere |
| `meeting_date`, `meeting_time_text` | Date; time as published (`8:15 AM`, "Upon adjournment"); the Register's date and time come from the body text, kept in `meeting_time_text` when no date parses |
| `title` | Agenda, Full Meeting Packet, Official Meeting Notice, the committee name |
| `location`, `chair` | `leg-schedule` only: `Location:` on House and Senate pages, `Room:` on joint commissions |
| `agenda_text` | `leg-schedule` agenda text and the Register notice body; null for CivicPlus (text only in the PDF) |
| `agenda_url`, `minutes_url`, `detail_url`, `media_url` | Links as published; `minutes_url` fills in weeks later, which changes the hash |
| `county_fips`, `city_name` | From the site config; null for state bodies |

Indexes: `(meeting_date)`, `(agency_id, meeting_date)`. Size: about 2,000 legislative meetings, 330 CivicPlus rows
and 150 Register notices a year at 1.5 KB, about 4 MB a year.

### meeting_bills (Part 3)

Bills on a legislative meeting's agenda: `meeting_id`, `bill` (`HF1316`), `session_year`, `author`, `title`,
`status_url`. Child of meetings, replaced with it. Index on `(bill, session_year)`. About 6,000 rows a year at
300 B, about 2 MB.

### people_index

Every published name and the record it sits on, for person_records and contractor_profile (HARD RULE 6).

| Column | Notes |
| ------ | ----- |
| `name`, `name_norm` | As published, and normalized |
| `entity_kind` | `person`, `business` or `unknown` (DLI `Bus_Pers`; else a business-suffix test) |
| `role` | Part 1: `parcel_owner`, `parcel_taxpayer`, `license_holder`, `license_dba`, `permit_owner`, `permit_applicant`, `permit_contractor`, `awardee`, `bidder`, `facility`. Part 2: `business_licensee`, `business_dba`, `license_owner`, `license_officer`, `license_applicant`, `card_holder`, `facility_administrator`, `contract_payee`, `payment_payee`, `environmental_site`, `case_party` |
| `record_table`, `record_id` | Points to the row |
| `shared_key` | The identifier that may join records as one entity: license number, `state_pin`, vendor id, Saint Paul `BusinessId`, AGED `iden` |
| `source_id`, `source_as_of`, `first_seen_at`, `removed_at` | |

Indexes on `name_norm`, `shared_key` and `(record_table, record_id)`. Rows are rewritten with their record. A name search reads only this
table, never a live source, and returns possible matches, not identities. About 5,800,000 rows (parcels 3.5M,
permit contacts 2.0M, licenses 0.3M, awards and bidders 40,000) at 170 B, about 1.0 GB.

Part 2 adds about 430,000 rows, about 75 MB (environmental sites 191,600, business licensees and DBAs 90,000,
license contacts 80,000, state contract payees 43,600, payment payees 34,000 a year), plus court parties once
`courtlistener` is unblocked (split from `case_name_full` on ` v. `). SWIFT publishes a person payee as `LAST
FIRST` (`DOE JANE`), so a person search also tries the words in the other order for `contract_payee` and
`payment_payee` rows.

### ingest_state

`source_id` (key), `cursor`, `next_due_at`, `last_success_at`, `last_error`, `rows_changed`, `rows_skipped`,
`last_warning`, `in_pass`. One row per source. `in_pass` is 1 while a pass spans ticks (the last run returned not
done) and 0 once it finishes. `rows_skipped` counts the records, files or reports the current or last pass could not
read and left out, added up over the pass's runs that did not fail, and `last_warning` gives that count with the
pass's first reason (cut at 200 characters); a finished pass keeps both until the next pass starts. A failed run sets
only `last_error` and `next_due_at`; a source marked `retriesSkippedReports` that failed only for too many skips also
saves its `cursor`, `in_pass` and pass totals. A run that could not read more than half of what it looked at fails
(`src/ingest/skips.ts`).

### live_cache

`key` (normalized query), `body`, `expires_at`. Filled by Part 3's live tools; keys are the tool name plus its
normalized input and page (`road_conditions|I94|crash|...`); each key holds one page of the tool's answer. About an hour per entry (a day for schools, whose layers change once a school year; 15 minutes for the WZDx work zones; a minute for 511 and 30 seconds for NexTrip,
whose data changes by the minute); the ingest cron deletes expired rows. Size is bounded by call volume: a few thousand
rows at up to 50 KB, under 200 MB.

### Billing (paid launch)

Customer tables, not public records, so no provenance columns (`migrations/0008_billing.sql`, `0009_alerts.sql`; plans and limits
in `src/billing/plans.ts`, design in `docs/billing.md`).

- `customers`: `id`, `email`, `plan` (`free` | `pro` | `business`), `stripe_customer_id` (unique),
  `stripe_subscription_id`, `webhook_url`, `webhook_secret`, `created_at`, `updated_at`, `upgrade_token` (unique; the
  Payment Link `client_reference_id`, see `docs/billing.md`), `alert_email` (where alert digests go, set by the
  customer), `alert_emailed_at` (when the last digest was sent; `migrations/0015_alert_email.sql` adds both).
- `api_keys`: `id`, `customer_id` (cascade), `key_hash` (SHA-256 hex, unique), `key_prefix` (first 12 characters,
  for display), `created_at`, `revoked_at`. The key itself is never stored.
- `usage`: `subject`, `day` (UTC date), `calls`; key `(subject, day)`. The subject is `customer:<id>`, or a hashed
  IP for calls without a key.
- `watch_items`: `id`, `customer_id` (cascade), `kind` (`license_number` | `contractor_name` | `parcel_pin` |
  `bid_search` | `permit_search`), `value` (contractor names as `name_norm`; a search's words, or empty), `county`
  (FIPS), `city`, `created_at`, `checked_at` (where `mndex_alerts` last read to), `pushed_at` (where the alert webhook
  last sent to), `emailed_at` (where the alert email last sent to); one row per customer, kind, value and place
  (`migrations/0009_alerts.sql` adds `pushed_at`, `0015_alert_email.sql` adds `emailed_at`).
- `ingest_ticks`: one row (`id` 1), `finished_tick_at`: the start time of the last finished ingest tick. Alert
  windows end there, because every row a tick writes carries that tick's start time.
- `normalize_state`: one row (`id` 1): `step` and `after_id` (where the re-normalization resumes) and `finished_at`
  (set at once on a database that held no rows).

## Size

| Group | Total |
| ----- | ----- |
| parcels, parcel_sales | about 2.25 GB |
| permits, permit_contacts | about 1.15 GB |
| people_index | about 1.0 GB |
| licenses, license_events, opportunities, awards, inspections | about 0.2 GB |
| Part 1 | about 4.6 GB |
| environmental_sites | about 0.12 GB |
| business_licenses, license_contacts, state contracts, payments, Part 2 people_index rows | about 0.15 GB |
| court_cases (planned, waits for `courtlistener`) | about 0.3 GB |
| Parts 1 and 2 | about 5.2 GB |
| meetings, meeting_bills (Part 3) | about 6 MB a year |
| live_cache (Part 3) | under 0.2 GB |
| All parts | about 5.4 GB |

All parts fit one D1 database under the 7 GB line, because Part 3's other sources are live. Parcels are the group to
move to their own binding if the total passes it.

## Source mapping

Record id is `source_record_id`. "parcels" means the target column has the same name. Every bid source fills
`agency_id` with its owner; every permit source fills `agency_id`, `city_name` and `county_fips` from its city.

### Parcels and licenses

| Source | Record id | Mapping |
| ------ | --------- | ------- |
| `metrogis-parcels` | `STATE_PIN` | Uppercase GAC fields to parcels (7 metro counties only) |
| `open-parcels` | `state_pin` | GAC fields to parcels, for the 53 non-metro counties only (DECISION 2026-12-06) |
| `dli-licenses` | `Lic_Number` | licenses; `Name`/`DBA_Name` to people_index |

### Bids and awards

| Source | Record id | Mapping |
| ------ | --------- | ------- |
| `hennepin-supplier-portal` | event id | title `AUC_NAME` (detail), description `DESCRLONG`, category, status `AUC_STATUS`, posted `STRT_DATE_CHAR`, due `END_DATE_CHAR`, contact `NAME1`; type from the id prefix |
| `ramsey-county-opportunities` | node id | title, `summary` as description, department, due from the "submit ... by" prose (`due_at` with a time, else `due_text`), estimate from the "award ... $" sentence, first email as contact, county file links as documents; status from the open or closed list, closed once past due |
| `dakota-county-bids` | AEM path | title (prefix `RFP - `, `RFQ - ` or `RFI - ` removed; type from the prefix), description, due from "Proposals due:" (or "Quotes due:") with the year from `lastModifiedDate` (`due_at` with a time, else the day as `due_text`; closed once past), the email paragraph as contact, documents; source_as_of is `lastModifiedDate` |
| `anoka-county-bids` | `Bid#` (path when `N/A`) | title, description, due `Opening Date`, SP number; award `Awarded To`, `Award Amount` (free text, `award_text` kept) |
| `washington-county-bids` | `bidID` | CivicPlus Bids parser; auctions and vendor notices skipped; `city_name` and `county_fips` from the site config (all CivicPlus bid sites) |
| `connex` | contract id | title `name`, `number`, description and ad text, work types, due `bidOpening`, posted `releaseToPublic`, city, engineer contact, SP/SAP number; status `open` (out for bid), `unknown` (upcoming) or `awarded`; award date `award`, bid opened (Central date), awardee organization name and Connex contractor id, positive ids only (people_index `shared_key` `connex:<id>`); `county_fips` from a county agency or a known city agency, `city_name` from `city` or a city agency; Minnesota rows only |
| `minneapolis-bids` | Event ID | title `Event Name`, category, posted `Start Date`, due `End Date`; tabulation bidders and totals to award_bidders by opportunity |
| `saint-paul-bids` | `<company>-<event>` (`1-1786`) | opportunities: `Name` as title, event number as `agency_number`, the name's department, `SourcingEventType` as type, supplier status (`Pending Award` closed), `_op_OpenDate_spc_date_cp_` as `posted_at`, `CloseDate` as `due_at`, an open event's summary `Description`; company 1 City, 3 Library, 8 SPRWS. Not yet stored (T-068): awardee from plan holders' `AwardedStatus=Yes`, tabulation to award_bidders |
| `rochester-bids` | accordion title | title (`Request for ...:` prefix removed; type from it), posted from "Opened:", due from the "... Due:" line (`due_at` with a time, else the day as `due_text`; closed once past, as items stay listed), PDF documents; the bidVAULT pointer item skipped |
| `bloomington-bids` | project number | title, body, due (marked `Z`, read as Central), detail URL |
| `brooklyn-park-bids` | name + packet URL | title, closing date as `due_text` (closed the day after), PDF links as documents; source_as_of is the page's `modified` |
| `maple-grove-bids` | `bidID` | CivicPlus Bids parser, bid number from the title; award sentence and bidder lines to contract_awards and award_bidders |
| `lakeville-bids`, `blaine-bids`, `st-cloud-bids`, `apple-valley-bids` | `bidID` | CivicPlus Bids parser plus `Bid Number`; QuestCDN number from `Plan & Spec Available`, `Bid Number` or the description |
| `eagan-bids` | contract number | title, contract number, bids-received date as `due_text`, Ad for Bid PDF; `awarded` with an award sentence, else `closed`; award date, awardee (people_index `awardee`), base bid from the sentence to contract_awards; entries that drop off the page stay stored; source_as_of is the page's JSON-LD `dateModified` |
| `burnsville-bids` | project number | title, number, Document Center link |
| `coon-rapids-bids` | `news:<AID>`, `document:<id>`, else the link | title ("Solicitation for Proposals" as `rfp`, "Request for Quotations" as `rfq`), summary as description, link; a deadline with its year in the summary as `due_text` (closed the day after); no posted date in the widget |
| `minnetonka-bids` | project number | title, numbers, due from prose, location, overview, engineer, QuestCDN number |
| `st-louis-park-bids` | PDF path without its `/v/<n>/` upload version | Information column as title (else the link title), link title as description, notice type as `status_raw` and type (bids as `bid`, proposals as `rfp`, qualifications or quotes as `rfq`; other legal notices skipped), first published date as posted, PDF; status `unknown` (the deadline is only in the PDF and rows stay listed about six months); rows that age off marked removed |
| `state-register` | agency_id:division:lowercased title (one row across the issues a notice runs in) | agency, department (division), title, body; due, contact (emails), links, QuestCDN eBidDoc and contract, project or docket number from the text; posted is the first issue's date |
| `mndot-lettings` | Contract Id | opportunity: SP number, list job description as title, CSV job description and county as description, district as department, letting date as `due_at`; award: low bidder as awardee with MnDOT vendor number, amount, letting date as `bid_opened_on` (`awarded_on` not published); all bidders to award_bidders; source_as_of is the abstract's Posted Date |
| `moorhead-bids` | post path | each post in the bids page's Open RFPs feed: `h1` title (RFQ or request for quotes as `rfq`, else `rfp`), posted date, `RFP - <department>` category as department, body text as description, due from the timeline's closing line (else a line naming a due date; with a time as `due_at`, else `due_text`; closed once past), PDF links as documents; posts that leave the feed marked removed |
| `spps-bids` | solicitation number | number (also `agency_number`) and title split from `Sol Name`, `Type` as `status_raw` and type (ITB as `bid`), synopsis as description, closing and pre-conference times (labelled CST, read as Central) as `due_at` and `prebid_at`, buyer as contact, the row's GetAll link as detail URL; closed once past due, as expired rows stay listed; rows that leave the list marked removed |
| `shakopee-bids` | Revize record id | each posting in the RFPs & Bids table: link text as title, `Project No.` in the summary line as `agency_number`, opening date as `posted_at`, closing date and time as `due_at` (`due_text` with no time; closed once past, as expired postings stay listed), summary line and the detail page's ad text (contact emails dropped) as description, `Quest project #` as `questcdn_id`, PDF links as documents, type from the title, then the text (RFQ, RFP or proposals, bids; else null); postings that leave the list marked removed |

### Permits and inspections

| Source | Record id | Mapping | Parcel |
| ------ | --------- | ------- | ------ |
| `minneapolis-permits` | `permitNumber` | type, `occupancyType` as sub type, work type, status, issued, completed (Central dates), `comments`, value, fees; `applicantName` contact (applicant, also `contractor_name` unless it is the owner's name), `fullName` (owner) | `APN` |
| `saint-paul-permits` | `CaseId` | `CaseNumber`, type, work class, status, applied, issued, final, expire, address, detail description and value; contacts with roles | `MainParcel` |
| `saint-paul-permits-open-data` | `PERMITNUMBER` | folder type, sub type, work type, status, issued, final and expiry dates, description, `EST_VALUE_OF_WORK` (`valuation_kind` `estimated`) else `STATE_VALUATION` (`state`); `CONTRACTORNAME` contact (contractor, also `contractor_name`) | `PIN` |
| `rochester-permits` | `Permit ID` | type, category, issued, valuation, work description; contractor and owner (first line) | none stored (only a 6-digit suffix); `address_norm` with the quadrant moved last |
| `bloomington-permits` | `Permit Number` | type `Building`, issued, location, description, `Total Valuation` (`valuation_kind` `city`); `Tenant Name` contact (tenant, not in people_index); source_as_of is the file's `Last-Modified` | address |
| `brooklyn-park-permits` | `Permit Number` | type, status, created, event date, fees, value, comments; `Issued To` (applicant) | address |
| `logis-epermits` | city code + `Permit #` | type, sub type, work type, description, dates; contractor | address |
| `blaine-permits` | `RecordNumber` | type, sub type, `Milestone` status, description; applicant | address |
| `st-cloud-permits` | `Permit Number` | Permit Type, Project Type (`sub_type`), Project Scope (`work_type`), description (a moving permit's "Moved from" location), applied, issued, valuation; BUSINESS NAME or Contractor Name contact (contractor, also `contractor_name`) | address |
| `burnsville-permits` | `Record #` | type `Commercial Building`, Construction Type as sub type, issued, description, valuation (`$ -` none); Contractor contact (contractor, also `contractor_name`; `Owner` and `N/A...` left out) | address |
| `moorhead-permits` | `PERMIT NUMBER` | type `New Residential Building`, section heading as sub type, `DATE` as issued, `LEGAL DESCRIPTION` as description, valuation; `CONTRACTOR` contact (contractor, also `contractor_name`), or for `SELF (<names>)` the names as owner (`permit_owner`); source_as_of is the memo date | `PARCEL NUMBER` `58.623.0400` as county_pin `58-623-0400`, state_pin `27027-58-623-0400` (matches `open-parcels`); address |
| `hennepin-septic` | `PERMIT_ID` | `PERMIT_NO`; type `Septic (SSTS)` with the `PERMIT_TYPE` code as sub type; status `other` (none published); site address and city (as typed) from layer 31; `source_as_of` is the pass start | `PID` |
| `shakopee-permits`, `cottage-grove-permits` | `CaseId` | as `saint-paul-permits` | `MainParcel` |
| `maplewood-permits` | Record Number | grid Record Type, Project Name as work type, description, status, opened date as `applied_on`, address (`address_norm` with the leading direction moved last); detail licensed professional (contractor, also `contractor_name` and `contractor_license_number`, `shared_key` the license number; placeholder skipped), owner, Job Value (`estimated`, $0 none); temporary applications skipped | detail `Parcel Number` |
| `roseville-permits` | Permit Number | as `maplewood-permits`, plus grid Expiration Date as `expires_on` (no project name, so no work type), street-only address (`address_norm` in Roseville, unit dropped), detail applicant (business, else person; `permit_applicant`, no phone or email) and Work Valuation | detail `Parcel Number` |
| `minneapolis-food-inspections` | `InspectionIDNumber` (violations add `ViolationIDNumber`) | inspections from the header row (`ViolationIDNumber` -1), violations from the rest; license ref `HealthFacilityIDNumber` | `APN` |

Overlaps: Saint Paul permits issued before 2025-07-01 come from the open-data layer and later ones from PAULIE
(the open-data number equals PAULIE's `CaseNumber`), so neither loads the other's years. LOGIS is the only source
for Apple Valley, Eden Prairie, Edina, Minnetonka, St. Louis Park and Maple Grove. Hennepin septic permits are
county permits on the same parcels as city permits, not duplicates.

### Part 2: businesses

| Source | Record id | Mapping | Parcel |
| ------ | --------- | ------- | ------ |
| `mmb-transparency` contracts | `Contract Id` | contract_awards: `Payee` as awardee (people_index `contract_payee`), `Total Contract Amount` as `award_cents` (often a not-to-exceed amount), `Contract Type` as `contract_type` and title, `Start Date` and `End Date` as `starts_on` and `ends_on`, `Contract Id` as `contract_number`, `Agency` as `agency_id` (`state-<slug>`, seeded into agencies on first sight); `awarded_on` empty (not published) | none |
| `mmb-transparency` payments | `<budget year>:<Payee trimmed>` | payments: payee (people_index `payment_payee`), `Payment Amount`, the budget year of the Go URL; `payer_agency_id` `state-mn` | none |
| `minneapolis-licenses` liquor | `liquor:<licenseNumber>` | business_licenses `liquor`: `licenseType` and `liquorType` as type and sub type, `licenseStatus` (`Approved` active, `Pending`, `Inactive`), issue and expiration dates, `licenseName` (people_index `business_licensee`), address, `lastUpdateDate` as `source_changed_on`, endorsements and ward in `details`, lat/long dropped (the parcel has the centroid) | `apn` as `27053-<apn>` |
| `minneapolis-licenses` rental | `rental:<licenseNumber>` | business_licenses `rental`: `category`, `tier`, `milestone` and `shortTermRental` in `details`, `status` (`Active` active, `In Process` pending, `Hold` other), issue and expiration dates (text, parsed), address, `licensedUnits` as `units`; owner and applicant with mailing addresses to license_contacts (`owner`, `applicant`; people_index `license_owner`, `license_applicant`) | `apn` as `27053-<apn>` |
| `saint-paul-licenses` | `CaseId` | business_licenses: `CaseNumber`, `CaseType` and `CaseWorkclass` as type and sub type, category from the type (`Liquor` liquor, `Food` food, `Tobacco` tobacco, `Rental` rental, `Competency Card` trade_card, else other), `CaseStatus` (`Active`, `Issued` active; `Expired`; `Withdrawn` cancelled), apply, issue and expire dates (Central), `CompanyName` and `DBA` (people_index `business_licensee`, `business_dba`, `shared_key` `stp-business:<BusinessId>`), `CompanyTypeName` as `entity_form`, `TaxID`, `BusinessId` as `business_ref`; card holder from the card detail to license_contacts (`holder`; people_index `card_holder`) | `MainParcel` as `27123-<MainParcel>` |
| `shakopee-licenses`, `cottage-grove-licenses` | `CaseId` | as `saint-paul-licenses`, business licenses only (Shakopee `ModuleName: 9` dog licenses skipped), category also from the number prefix (`RENT` rental, `LIQ` liquor, `FOOD` food, `CRR` and `CBD` other); public contacts to license_contacts (`Owner` owner, `Applicant` applicant, others `other` with `role_raw`; people_index `license_owner`, `license_applicant`) | `MainParcel` as `27139-` (Shakopee) or `27163-` (Cottage Grove); else address |
| `maplewood-licenses`, `roseville-licenses` | Record Number | business_licenses from the Accela grid as `maplewood-permits` reads it: record type as type and `lblShortNote` as sub type (Application, License and Renewal records each kept as a row, since the grid does not link them; Animal and Plan Review types skipped), category from the type (liquor, food, tobacco, rental, City Contractor and Building or Public Works Contractor as `trade_card`, else other), `lblProjectName` as DBA (Maplewood; `<company> dba: <trade name>` split into name and DBA, a rental's street dropped; people_index `business_licensee`, `business_dba`) or name (Roseville contractors), status, opened date as `applied_on` (none for Roseville, whose grid has no Date column), expiration date, address; a massage therapist's name as the licensee and to license_contacts (`holder`) | `address_norm` at write time, when one live parcel matches |
| `rochester-licenses` | License Number | business_licenses `rental` from the same Accela grid (no DBA column): license number, `R Rental Housing` as type, status (`Issued` active, `Expired-First Warning` and `Expired-Final Warning` expired, `Terminated` inactive, `Denied` cancelled), opened date as `applied_on`, expiration date, address; from the detail page (fetched for new or changed grid rows only), units, and project description, building type, term, variance, owner-occupied, compliance and next inspection dates and subdivision in `details`, the owner with mailing address to license_contacts (`owner`; people_index `license_owner`), each manager person (`other`, `role_raw` `Manager`) and, as its own row, the manager's company (`other`, `role_raw` `Manager company`), with the address; managers are not in people_index; the "Property Owner information" contact repeats the owner and is skipped | as `rochester-permits`: `address_norm` with the quadrant moved last; the 6-digit parcel suffix kept in `details` |
| `mngeo-health-facilities` | `<hfid>:<provider_type>` | business_licenses `health_facility`: `provider_type` as type, `license_type` as `entity_form`, `name` (cut at 30 characters, people_index `facility`), address, city, zip, `hfid` as `business_ref`, status `active` (listed); `adminstrator` to license_contacts (`administrator`; people_index `facility_administrator`); telephone not stored | address |
| `mpca-wimn` | `site_id` | environmental_sites as above (people_index `environmental_site`) | address |
| `age-liquor-licenses` (needs-human) | `iden` | business_licenses `liquor`: `LicenseTypeCode` as type, `LicenseeName` and `DBA`, `LicenseStatus` (`Approved` active, `Canceled` cancelled), address with suite, `ExpiredDate`, `Lic_Start_Date` as issued, `modifiedDate` as `source_changed_on`, `IssuingAuthority` as `agency_id` and `County`; owners and officers to license_contacts (`officer`; people_index `license_officer`, `shared_key` `aged:<iden>`) | address |
| `courtlistener` (needs-human) | docket `id` | court_cases from dockets whose `court_id` is a Minnesota court | none |

Overlaps: Minneapolis and Saint Paul liquor licenses are also state AGED licenses; both rows stay (different
license numbers and fields), and tools group them by `state_pin` or `address_norm`. A state contract can also appear
as an `osp-solicitations` event (same SWIFT `Contract Id`).

### Part 3: stored meetings

| Source | Record id | Mapping |
| ------ | --------- | ------- |
| `civicplus-agendas` | `<site host>:<numeric id from _MMDDYYYY-id>` | meetings: category `h2` as `body`, date from the `strong` text (and `file_id`), link text as `title`, `ViewFile/Agenda` and `ViewFile/Minutes` links as `agenda_url` and `minutes_url`; `agency_id`, `county_fips` and `city_name` from the site config |
| `legistar-meetings` | `<client>/<EventId>` (`stpaul/7839`) | meetings: `EventBodyName` as `body`, `EventDate` as `meeting_date`, `EventTime` as `meeting_time_text`, `EventComment` (`CANCELED`) as `title`, `EventLocation`, agenda and minutes PDFs, the InSite page as `detail_url`, video as `media_url`, `EventLastModifiedUtc` as `source_as_of`; `agency_id`, `county_fips` and `city_name` from the client config |
| `leg-schedule` | item id (`h_39455`, `s_19748`) | meetings: chamber from the id prefix and card, committee `h3` as `body` and `title`, `d1` as `meeting_date`, the time divider as `meeting_time_text`, `Location`, `Chair`, agenda text, the permalink as `detail_url`, `lrl.mn.gov/media` link as `media_url`; `agency_id` `state-legislature`; each bill link to meeting_bills (number, `session_year` from the link, author, title) |
| `state-register` Official Notices | `recordId` as for its bid notices (`<agency id>:<division>:<title lowercased>`), plus the meeting date, since a board reuses the same title every meeting | meetings (when the title names a meeting or hearing): agency heading as `agency_id` and `body`, title, body as `agenda_text`, meeting date and time (`meeting_time_text`) parsed from the body (`will meet on Thursday, December 10, 2026, at 12:00 p.m.`); a notice with no date is skipped; the issue PDF page as `detail_url` |

### Part 3: live sources

No table; each tool maps the response at call time.

| Source | Query | Returns |
| ------ | ----- | ------- |
| `mndot-511` | `events/map-features` (whole state, filtered in the Worker) | event type, roads, direction, location, start and end, description, county |
| `mndot-wzdx` | the WZDx feed (whole state, filtered in the Worker) | road, direction, mileposts, start and end dates, vehicle impact |
| `metro-transit` | NexTrip `/nextrip/{stop_id}` | stop, alerts, departures with route, direction, destination, time and real-time flag |
| `mde-schools`, `nces-ccd` | program locations `/query` by name, city, county, district, type or point; NCES `/query` by the page's NCES ids; district and attendance-area `/query` at a point | school, grades, address, district; enrollment and teachers joined on NCES id; serving district and schools |
| `mpca-air` | `reportingarea.dat` (filtered to Minnesota) | AQI, category, pollutant, forecast and discussion per reporting area |
| `mpca-impaired-waters` | ArcGIS `/query` by name, county or `auid` | water body, pollutants, affected uses, listing year |

## Joins and expected match rates

The rates are estimates from small checks in discovery (one to a few records each); the build measures them.

| Join | Key | Expected |
| ---- | --- | -------- |
| permits to parcels | `state_pin` from the source PIN (Minneapolis, Saint Paul, Shakopee, Cottage Grove, Maplewood, Roseville, Hennepin septic, food inspections) | over 95% |
| permits to parcels | `address_norm` (LOGIS, Blaine, Bloomington, Brooklyn Park, St. Cloud, Burnsville, Rochester) | 75-90%; units and new addresses miss |
| permits to licenses | `contractor_license_number` = `license_number` (Roseville; Maplewood, whose numbers have DLI's shape, `EA807196`) | over 95% of those permits |
| permits to licenses | `contractor_name_norm` = `name_norm` or `dba_name_norm` | 50-70% of permits with a contractor; possible matches |
| awards and bidders to licenses | `awardee_name_norm`/`bidder_name_norm` to license names | 20-40%: road and utility firms often hold no DLI license |
| awards to opportunities | same-source key (Connex id, MnDOT Contract Id, Maple Grove `bidID`, Anoka `Bid#`, Eagan contract number) | 100% within a source |
| opportunities across sources | `questcdn_id`, `state_project_number` | where both sources print the number |
| inspections to parcels | `APN` | over 95% |
| people_index across tables | `shared_key` only; names alone stay possible matches | n/a |
| business_licenses to parcels | `state_pin` from the source PIN (Minneapolis, Saint Paul, Shakopee, Cottage Grove rentals) | over 95% (3 of 3 checked for Minneapolis and Saint Paul; the Shakopee and Cottage Grove PINs are the permit sources' field) |
| business_licenses to parcels | `address_norm` (health facilities, AGED) | 75-90% |
| environmental_sites to parcels | `address_norm` | 60-80%; many sites are rural, a project or an intersection |
| business names across Part 2 and Part 1 | `name_norm` (and `dba_name_norm`) across business_licenses, licenses, contract_awards, payments, environmental_sites, permit contractors | 20-40% of business licenses match another table; possible matches only |
| state contracts to payments | `awardee_name_norm` = `payee_name_norm` (same SWIFT payee text) | over 90% of contracts with a payment in the year |
| Saint Paul trade cards to DLI licenses | card company `name_norm` to `licenses.name_norm` | 50-70%; possible matches |
| meeting_bills to bill status | `bill` and `session_year` to the Revisor and chamber bill pages (links as published) | 100% of bills on a legislative agenda |
| `mde-schools` to `nces-ccd` | `fed_schnum` = `NCESSCH` | over 95% of public schools (nonpublic programs have no NCES row) |
| `mpca-impaired-waters` lakes to DNR lakes | `auid` = DNR lake id (`dnr-lakefinder`, `dnr-commons`) | waits for the DNR agreement |

No businesses table: the Secretary of State registry is paid and its terms forbid scraping (`sos-business-data`,
DECISION 2026-12-07), so no source publishes an SOS file number for free. A business is found by `name_norm` across
the tables above; only a source's own id (`BusinessId`, `iden`, a license number) joins records as one entity.
