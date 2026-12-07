# Normalized Schema

Created: 2026-12-06 · Last updated: 2026-12-07

The D1 tables that ingestion (`src/ingest/<id>.ts`) writes and the MCP tools read. Part 1 tables are defined here;
Parts 2 and 3 add theirs when their discovery finishes. Source details are in `docs/sources/<id>.md`, and each
source's registry entry (`sources/registry.yaml`) gives its schedule and incremental strategy. Migrations in
`migrations/` must match this file.

## Conventions

- Every Part 1 source is `access_mode: stored`: each one is a bulk file, a page, or feeds a join, people_index or
  an alert. No Part 1 table is live, so live_cache stays empty until a live source arrives.
- Timestamps are ISO 8601 text in UTC (`2026-12-06T15:00:00Z`); date-only values are `YYYY-MM-DD`. Central-time
  source values are converted to UTC. When a source gives a date only as prose, the parsed value goes in the
  typed column and the original text in a `*_text` column, so a bad parse never loses data.
- Money is integer cents in `*_cents` columns.
- `name_norm`: uppercase, `&` to `AND`, punctuation removed, spaces collapsed, and a trailing business suffix
  (`LLC`, `INC`, `CO`, `CORP`, `COMPANY`, `CORPORATION`, `LTD`, `LLP`) dropped. Used for every name match.
- `address_norm`: uppercase, unit removed, street type and direction abbreviated to USPS forms (`AVENUE` to `AVE`,
  `NORTH` to `N`, `LANE`/`LA` to `LN`), then `|` and the city name uppercase (`10390 RANIER LN N|MAPLE GROVE`).
  Sources that give a street only (LOGIS, Blaine) take the city from the source.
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

Index: `awardee_name_norm`, `awarded_on`. About 7,500 rows (Connex 5,416; MnDOT about 1,750 since 2016), about
600 a year, at 500 B, about 5 MB.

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

### people_index

Every published name and the record it sits on, for person_records and contractor_profile (HARD RULE 6).

| Column | Notes |
| ------ | ----- |
| `name`, `name_norm` | As published, and normalized |
| `entity_kind` | `person`, `business` or `unknown` (DLI `Bus_Pers`; else a business-suffix test) |
| `role` | `parcel_owner`, `parcel_taxpayer`, `license_holder`, `license_dba`, `permit_owner`, `permit_applicant`, `permit_contractor`, `awardee`, `bidder`, `facility` |
| `record_table`, `record_id` | Points to the row |
| `shared_key` | The identifier that may join records as one entity: license number, `state_pin`, vendor id |
| `source_id`, `source_as_of`, `first_seen_at`, `removed_at` | |

Indexes on `name_norm`, `shared_key` and `(record_table, record_id)`. Rows are rewritten with their record. A name search reads only this
table, never a live source, and returns possible matches, not identities. About 5,800,000 rows (parcels 3.5M,
permit contacts 2.0M, licenses 0.3M, awards and bidders 40,000) at 170 B, about 1.0 GB.

### ingest_state

`source_id` (key), `cursor`, `next_due_at`, `last_success_at`, `last_error`, `rows_changed`. One row per source.

### live_cache

`key` (normalized query), `body`, `expires_at`. Empty in Part 1.

### Billing (paid launch)

Customer tables, not public records, so no provenance columns (`migrations/0008_billing.sql`, `0009_alerts.sql`; plans and limits
in `src/billing/plans.ts`, design in `docs/plans/paid-launch.md`).

- `customers`: `id`, `email`, `plan` (`free` | `pro` | `business`), `stripe_customer_id` (unique),
  `stripe_subscription_id`, `webhook_url`, `webhook_secret`, `created_at`, `updated_at`.
- `api_keys`: `id`, `customer_id` (cascade), `key_hash` (SHA-256 hex, unique), `key_prefix` (first 12 characters,
  for display), `created_at`, `revoked_at`. The key itself is never stored.
- `usage`: `subject`, `day` (UTC date), `calls`; key `(subject, day)`. The subject is `customer:<id>`, or a hashed
  IP for calls without a key.
- `watch_items`: `id`, `customer_id` (cascade), `kind` (`license_number` | `contractor_name` | `parcel_pin` |
  `bid_search` | `permit_search`), `value` (contractor names as `name_norm`; a search's words, or empty), `county`
  (FIPS), `city`, `created_at`, `checked_at` (where `mndex_alerts` last read to), `pushed_at` (where the alert webhook
  last sent to); one row per customer, kind, value and place (`migrations/0009_alerts.sql` adds `pushed_at`).
- `ingest_ticks`: one row (`id` 1), `finished_tick_at`: the start time of the last finished ingest tick. Alert
  windows end there, because every row a tick writes carries that tick's start time.

## Size

| Group | Total |
| ----- | ----- |
| parcels, parcel_sales | about 2.25 GB |
| permits, permit_contacts | about 1.15 GB |
| people_index | about 1.0 GB |
| licenses, license_events, opportunities, awards, inspections | about 0.2 GB |
| Part 1 | about 4.6 GB |

Part 1 fits one D1 database under the 7 GB line. Parcels are the group to move to their own binding if Parts 2 and
3 push the total past it.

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
| `washington-county-bids` | `bidID` | CivicPlus Bids parser; auctions and vendor notices skipped |
| `connex` | contract id | title `name`, `number`, description and ad text, work types, due `bidOpening`, posted `releaseToPublic`, city, engineer contact, SP/SAP number; status `open` (out for bid), `unknown` (upcoming) or `awarded`; award date `award`, bid opened (Central date), awardee organization name and Connex contractor id (people_index `shared_key` `connex:<id>`); Minnesota rows only |
| `minneapolis-bids` | Event ID | title `Event Name`, category, posted `Start Date`, due `End Date`; tabulation bidders and totals to award_bidders by opportunity |
| `saint-paul-bids` | event + company | title, `EventReference`, type, posted `OpenDate`, due `CloseDate`, description, buyer; awardee from `AwardedStatus=Yes`; tabulation to award_bidders |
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

Part 2 adds businesses, which join to licenses and contract_awards by business name and Secretary of State file
number.
