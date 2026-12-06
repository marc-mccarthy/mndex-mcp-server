# Shakopee RFPs and Bids

Created: 2026-12-06 · Last updated: 2026-12-06

The City of Shakopee posts its requests for proposals and bids on one page of its Revize CMS website:
<https://shakopeemn.gov/business_development/rfps_bids.php>. "Non-transportation bids are also published in
the official city newspaper, the New Prague Times, as required by law." Construction plans are on QuestCDN.
Registry entry: `shakopee-bids`.

## Terms

- `shakopeemn.gov/robots.txt` and `www.shakopeemn.gov/robots.txt`: 404 (no rules).
- No terms of use, disclaimer or reuse clause on the city website.

Result: `automation_allowed: unclear`, `cost_model: free`. Better route: a written OK to republish from the
city; row in `docs/access-options.md`.

## Endpoints

| Endpoint | Use |
| -------- | --- |
| `GET https://shakopeemn.gov/business_development/rfps_bids.php` | The list: one table per posting |
| `GET https://shakopeemn.gov/bid_detail_T5_R<id>.php` | One posting's advertisement text and links |

No paging. Each posting has a Revize record id (`RZ.recordid` in the list markup; `rfpbid_rz<id>` anchor).

## Fields

List row (per posting table): title (link to the detail page), a short summary line under it (project name and
number, or `Addendum #1`), posting date and time, due date and time (`February 05, 2026 10:00 AM`).

Detail page: page title (`<title>`, the project name), and a body paragraph with the advertisement text, links
to the bid PDF under `/Documents/Business And Development/RFPs Bids/`, the QuestCDN project number
(`Quest project #10010821`) and a city contact (name, phone and city email; do not store the email).

## Size and freshness (2026-12-06)

- 2 postings listed: record 25, Valley Crest Park Improvement Project No. PR-20-003 (posted 2026-01-22, due
  2026-02-05), and record 24, the SS4A Safety Action Plan RFP (posted 2026-01-08, due 2026-02-11).
- Record ids reach 25. Record 23 (Schroeder House and Livery Rehabilitation) is off the list but its detail page
  still loads; record 1 is a 404.

## Ingestion notes

Daily: read the list; fetch the detail page for each new record id; set `removed_at` when a posting leaves the
list. The source has few postings, so priority 3.

## Join keys

City project number in the summary (`PR-20-003`), QuestCDN project number in the detail. No awardees, bidders,
address or parcel. Shakopee is not in `connex`.
