# Burnsville Commercial Building Permits

Created: 2026-12-06 · Last updated: 2026-12-07

Commercial building permits issued by the City of Burnsville, from the monthly PDF reports on the
[Permit Reports](https://www.burnsvillemn.gov/1549/Permit-Reports) page. Registry entry: `burnsville-permits`.
The city's bids are `burnsville-bids`.

- **Monthly Commercial Building Report PDFs** (the ingestion source): every commercial building permit
  issued in the month, with contractor and valuation. Residential and trade permits are not reported.
- **OpenGov Citizen Services portal** (`https://burnsvillemn.portal.opengov.com/`, also
  `burnsvillemn.viewpointcloud.com`): the live permit system. Its public "Search for public records" page
  (Locations and Records tabs, no login) runs a Cloudflare Turnstile check before each search. In Playwright
  the challenge returned 401 and the search stayed at "Searching..."; MNdex does not get past bot checks, so
  the portal is not used. Its data API is `https://api-east.viewpointcloud.com/v2/burnsvillemn/...` (only
  `general_settings/1` was seen).

## Reports page

CivicPlus content page, "Commercial Building Permit Reports", with one Document Center PDF per month from
January 2024 to November 2026 under year headings (2026, 2025, 2024). "For older reports, please submit a
Data Request" (GovQA). Links are either `/DocumentCenter/View/<id>/<Month-YYYY>-Commercial-Building-Report`
(2026) or `https://burnsvillemn.gov/DocumentCenter/View/<id>` with no slug (2025 and earlier), so read the
month from the link text (`November 2026`). Slugs have typos (`August-2026-Commercial-Buidling-Report`).

## PDF format

One landscape page per month in the samples: November 2026 is 30,829 bytes with 14 rows, January 2024 is
53,208 bytes with 11 rows. Text PDF (the text extracts cleanly). Title "Commercial Building Report", then
the month, then one table:

| Field | Type | Notes |
| ----- | ---- | ----- |
| Record # | text | `BCOM-<YY>-<n>`, the OpenGov record number; the year is the application year, so January 2024 lists `BCOM-23-183` |
| Date Issued | date | `M/D/YYYY` |
| Location | text | Street address with optional `, Unit <x>`; no city, ZIP or parcel |
| Construction Type | text | `Remodel`, `Roof`, `Tenant Improvement`, `New Construction`, `Retaining Wall`, `Shell`, ... |
| Description of Work | text | Free text, often the tenant or project name |
| Contractor | text | Company or person as entered (`horizon roofing inc`); no license number; sometimes the owner's name, `Owner` or `N/A, no new construction taking place` |
| Valuation | money | `$ 2,500,000.00` with padding after `$`; `$ -` when none was given |

Rows are not sorted by date. The column positions shift from month to month (June 2025 has 30 rows on one
page), so the ingester reads them from the header line. The Document Center answers a first request with a
session cookie and a 302 to the same URL; a client that drops the cookie loops.

## Terms

- `robots.txt`: `User-agent: *` disallows admin, search, calendar and RSS paths with `Crawl-delay: 10`;
  ClaudeBot and Claude-SearchBot are in a named AI-crawler group that repeats the same Disallow list plus
  "expensive-endpoint blocks" (`/calendar.aspx`, `/bids.aspx`, `/faq.aspx`, ...). Neither group disallows
  `/1549/` or `/DocumentCenter/`.
- [Copyright page](https://www.burnsvillemn.gov/copyright): only "CivicPlus Content Management System ©
  1997-2026 CivicPlus. All rights reserved." `/disclaimer` returns 404. No reuse, bot or scraping clause
  found.
- OpenGov portal: Cloudflare Turnstile on search; terms not read.

Result: `automation_allowed: unclear` (no reuse terms), `cost_model: free`.

## Volume and incremental fetch

- 14 permits in 2026-11, 11 in 2024-01: about 150 to 250 a year, about 35 months online.
- Monthly: fetch the reports page, find month links not yet loaded, fetch the PDF, inflate its streams with
  `DecompressionStream('deflate')`, read the table and upsert by Record # with content_hash. Backfill all
  35 months in a few ticks.

## Join keys

- Record # (also the OpenGov record).
- Location (street and unit, no city) to `metrogis-parcels` / `open-parcels` (Dakota County) after adding
  "Burnsville".
- Contractor name (no license number) to `dli-licenses` by normalized name.
