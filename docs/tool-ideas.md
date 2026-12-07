# Tool Ideas

Created: 2026-12-06 · Last updated: 2026-12-07

The MCP tools each part's audience would use most, ranked by what a paying customer would value. Each is
registered as `mndex_<name>`, is read-only, pages its results (`limit` up to 100, `cursor`) and returns each
record's source name, link and as-of date. Tables are in `docs/schema/normalized.md`.

## Part 1: Contractors and trades

| Rank | Tool | What it answers | Reads |
| ---- | ---- | --------------- | ----- |
| 1 | `new_bids` | Bids and RFPs posted since a date, filtered by agency, county, city, category, type or keyword; the alert feed | opportunities, agencies |
| 2 | `search_bids` | Open or past solicitations by keyword, agency, status or due-date window, with documents and QuestCDN or SP numbers | opportunities, agencies |
| 3 | `license_changes` | Licenses added, changed, lapsed, revoked, suspended or flagged for enforcement since a date, filtered by type, subtype, city or zip | license_events, licenses |
| 4 | `contractor_profile` | One contractor: license status and history, permits pulled (by license number, else possible name matches), bids won and bids placed | licenses, license_events, permits, permit_contacts, contract_awards, award_bidders, people_index |
| 5 | `property_profile` | One parcel by PIN or address: owner, taxpayer, value, use, building, sale history, permits and inspections | parcels, parcel_sales, permits, permit_contacts, inspections |
| 6 | `new_permits` | Permits issued (or applied for) since a date, by city, county, type, valuation or contractor; leads for suppliers and subs | permits, permit_contacts |
| 7 | `lookup_license` | A license by number, or license holders by name, type and status | licenses |
| 8 | `contract_awards_for` | Awards and bid tabulations by agency, awardee or bidder name and date: who won, at what price, who else bid | contract_awards, award_bidders, opportunities |
| 9 | `person_records` | Every Part 1 record where a name appears in its published role (parcel owner or taxpayer, license holder, permit party, awardee, bidder, food facility), as possible matches with the matching fields; joined only by a shared license number or PIN | people_index, then the record tables |
| 10 | `inspection_history` | Food inspections for a facility name or address: score, date and violations | inspections, inspection_violations |

`mndex_status` already reports each source's freshness and last error from ingest_state.

## Part 2: Minnesota businesses

No free source publishes Secretary of State filings (`sos-business-data` is paid and forbids scraping), so a
business is found by name across the tables below, as possible matches.

| Rank | Tool | What it answers | Reads |
| ---- | ---- | --------------- | ----- |
| 1 | `business_profile` | One business by name: state contracts and payments, city and state business licenses (with owners and officers), DLI licenses, environmental sites, bid awards and permits pulled, grouped by each source's own id and shown as possible matches by name | business_licenses, license_contacts, contract_awards, payments, licenses, environmental_sites, permits, people_index |
| 2 | `state_contracts` | State agency contracts by payee, agency, contract type, amount, or start or end window; contracts ending soon are re-bid leads | contract_awards, agencies |
| 3 | `new_business_licenses` | City and state business licenses issued, new or changed since a date, by city, county, category (liquor, rental, food, tobacco, trade card) or status; leads for distributors and suppliers, and the alert feed | business_licenses, license_contacts |
| 4 | `search_business_licenses` | Business licenses by name, DBA, number, address, category or status, with owners, officers, applicants and card holders where published | business_licenses, license_contacts |
| 5 | `vendor_payments` | What the state paid a payee in each budget year, ranked or by name | payments |
| 6 | `environmental_sites` | MPCA sites by name, address, city, county, program (air, stormwater, tanks, leak sites, cleanups) or active flag; due diligence for a property or business | environmental_sites |
| 7 | `person_records` | Extends the Part 1 tool to the Part 2 roles: business licensee or DBA, license owner, officer, applicant or card holder, facility administrator, state contract or payment payee, environmental site name; payee names are tried in both word orders | people_index, then the record tables |
| 8 | `rental_licenses` | City rental licenses (Minneapolis, Saint Paul, Rochester, Shakopee, Cottage Grove, Maplewood, Roseville) by owner, address, parcel or units; for investors, property managers and lenders | business_licenses, license_contacts, parcels |
| 9 | `court_cases_for` | Federal District of Minnesota and Minnesota appellate cases naming a business, with the court notice and FCRA limit; waits for `courtlistener` (needs-human) | court_cases, people_index |

`property_profile` (Part 1) also shows the business and rental licenses and environmental sites on a parcel.

## Part 3: All things Minnesota

The free public layer. Most Part 3 sources are live (DATA DESIGN 1): the tool queries the source's API at call
time through live_cache, with a fetch timeout and a clear error when the source is down. Only meetings are stored.
Lakes, parks, school report cards and elections wait on the owner (`dnr-lakefinder`, `dnr-commons`,
`mde-report-card`, `sos-election-results` are needs-human), so `lake_info`, `park_info` and `election_results`
are not listed yet. Part 3 has no person search: its sources publish no people in a searchable role (meeting
chairs and candidates are public officials, not indexed).

| Rank | Tool | What it answers | Reads |
| ---- | ---- | --------------- | ----- |
| 1 | `road_conditions` | Active 511 events (closures, crashes, winter driving conditions, weight limits) by road, words such as a city name, or near a point (511 events carry only the state's FIPS, so no county filter) | `mndot-511` live, live_cache |
| 2 | `road_construction` | MnDOT work zones by road, words, status, date window or near a point (no county field in the feed), with direction, mileposts, dates and lane impact | `mndot-wzdx` live, live_cache (511's construction events are the same CARS events and show in `road_conditions`) |
| 3 | `upcoming_meetings` | Public meetings by body, government, county, keyword or date window: legislative committee hearings with agenda and bills, and county and city board agendas and minutes | meetings |
| 4 | `school_info` | Public and nonpublic schools by name, city, county, district, type or near a point (in name order, with distance): grades, address, website, enrollment by grade and race, teachers, lunch eligibility; for a point, the district and the attendance-area schools serving it | `mde-schools` and `nces-ccd` live (joined on NCES id, public schools only), live_cache |
| 5 | `transit_departures` | Next departures and alerts at a stop (by stop number, optionally one route), for Metro Transit and the other agencies in NexTrip; stops by street wait on a sample of `/nextrip/stopid/{street}` | `metro-transit` live, live_cache |
| 6 | `air_quality` | Current and yesterday's AQI and MPCA's forecast for a reporting area or city, with MPCA's discussion, labeled preliminary | `mpca-air` live, live_cache (waits on the owner's AirNow form, docs/progress.md) |
| 7 | `impaired_waters` | Whether a lake or stream is on the impaired waters list, with pollutants, affected uses and listing years, by name, county, DNR lake id or impairment (at least one), in name order with MPCA's disclaimer; beaches, wetlands and waters partly within reservations wait on a sample of their layers | `mpca-impaired-waters` live, live_cache |
| 8 | `bill_hearings` | When and where a bill (HF or SF number) is heard, with committee, chair and agenda | meetings, meeting_bills |
