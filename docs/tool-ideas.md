# Tool Ideas

Created: 2026-12-06 · Last updated: 2026-12-06

The MCP tools each part's audience would use most, ranked by what a paying customer would value. Each is
registered as `mndex_<name>`, is read-only, pages its results (`limit` up to 100, `cursor`) and returns each
record's source name, link and as-of date. Tables are in `docs/schema/normalized.md`. Parts 2 and 3 add their
sections when their discovery finishes.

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
