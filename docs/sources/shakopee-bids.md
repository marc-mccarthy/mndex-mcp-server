# Shakopee RFPs and Bids

Created: 2026-12-06 · Last updated: 2026-12-10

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

- The saved list (`samples/shakopee-bids/rfps_bids.html`) has 19 postings, record ids 14 to 39, newest first:
  record 39, City of Shakopee Facilities Study (opening 2026-11-18, closing 2026-12-18 4:30 PM), down to record
  14 (closing 2025-09-03). Expired postings stay listed for months, among them record 25, Valley Crest Park
  Improvement Project No. PR-20-003 (opening 2026-01-22, closing 2026-02-05), and record 24, the SS4A Safety
  Action Plan RFP. The two columns are headed "Opening Date/Time" and "Closing Date/Time"; an opening cell can
  have no time (`November 18, 2026 :`).
- Record 1 is a 404.

## Ingestion notes

`src/ingest/shakopee-bids.ts`, daily: read the list, fetch every listed posting's detail page (a few dozen pages
a day at most, so changed ad text and documents are caught), and set `removed_at` when a posting leaves the list.
A posting is `open` until its closing time passes. The ad text names a city contact with an email; the email is
dropped, with an "or", "at" or "to" it leaves dangling before punctuation ("952-233-9345 or ." reads
"952-233-9345."), and the name and phone are kept as published. Priority 3.

## Join keys

City project number in the summary (`PR-20-003`), QuestCDN project number in the detail. No awardees, bidders,
address or parcel. Shakopee is not in `connex`.
