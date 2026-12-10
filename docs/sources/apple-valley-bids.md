# City of Apple Valley Bids

Created: 2026-12-06 · Last updated: 2026-12-10

The City of Apple Valley posts its bids in the CivicPlus Bids module: street, utility and building
construction, equipment and professional services. The city designates its website for soliciting
transportation project bids (yearly public notices posted as bids 100 and 118). Construction bid documents and
online bidding are on QuestCDN; each construction bid names its QuestCDN project number. Registry entry:
`apple-valley-bids`.

- List <https://www.applevalleymn.gov/bids.aspx> (open bids) and
  <https://www.applevalleymn.gov/bids.aspx?CatID=showStatus&txtSort=Category&showAllBids=on> (all bids).
- Detail `bids.aspx?bidID=<id>`.
- Same module and markup as `maple-grove-bids` (`docs/sources/maple-grove-bids.md`), plus a `Bid Number` row
  on construction bids (`City Project 2026-105`).

## Terms

- Footer of the [copyright page](https://www.applevalleymn.gov/copyright): "© 2006-2026 Apple Valley, MN and
  its representatives. All rights reserved." No terms of use, reuse or bot clause.
- `robots.txt`: the same as Coon Rapids and Maple Grove. `User-agent: *` disallows admin, search, map and RSS
  paths with `Crawl-delay: 10`; the group naming AI and SEO crawlers (`ClaudeBot` and others) also disallows
  `/bids.aspx`, `/RSSFeed.aspx` and `/CivicAlerts.aspx`.
- Plain HTTP gets 200; no bot check.

Result: `automation_allowed: unclear` (robots.txt disallows `/bids.aspx` for named crawlers, and "All rights
reserved" with no reuse grant), `cost_model: free`, `status: verified`, priority 2 (current construction bids
with QuestCDN project numbers, but no awardees).

## Endpoints

| Endpoint | Use |
| -------- | --- |
| `GET /bids.aspx` | Open bids grouped by category, HTML |
| `GET /bids.aspx?CatID=showStatus&txtSort=Category&showAllBids=on` | Open and closed bids |
| `GET /bids.aspx?bidID=<id>` | One bid, HTML |

No paging. RSS (`/RSSFeed.aspx`) is disallowed for named crawlers and was not used.

## Fields

List: categories `Bid Postings in Official Newspaper`, `Building Projects`, `Equipment and Vehicles`,
`Professional Services`, `Streets, Pathways, & Utilities`; each row has the title link (`bidID`, the key), a
summary cut at about 150 characters, status (`Open`, `Closed`) and closing time (`12/7/2026 2:00 PM` or `Upon
Contract`).

Detail: `Bid Number` (construction only), `Bid Title`, `Category`, `Status`, `Description` (the full
Advertisement for Bids as HTML: work, bid opening time and place, bid security, and for construction "the Quest
CDN project number is 10152832"), `Publication Date/Time`, `Closing Date/Time`. No awardee or bid results;
statuses seen are only `Open` and `Closed`.

## Size and freshness

On 2026-12-06: 2 open (one is a standing notice) and 14 in all, the oldest live posting from 2022; closed bids
from 2026 stay listed. About 10 a year. Incremental: fetch the all-bids list daily, the detail for new
`bidID`s and for any whose status or summary changed.

## Ingestion

`src/ingest/apple-valley-bids.ts`, through the shared `src/ingest/civicplus-bids.ts` (see
`docs/sources/washington-county-bids.md`), runs daily with the 10-second crawl delay and skips the `Bid Postings
in Official Newspaper` category. The `Bid Number` row goes to `agency_number` as published (`City Project
2026-105`); the `Quest CDN project number is ...` sentence in the description goes to `questcdn_id`. Each bid is stored with `city_name` Apple Valley and `county_fips` 27037 (Dakota). No awards are
read.

## Join keys

City project number (`2026-105`), QuestCDN project number (in the description), agency (City of Apple
Valley). Apple Valley is not among the agencies `connex` lists by count.

## Quirks

- Emails in the description are written by JavaScript (`arrEmail1`), so plain HTML has no address; keep the
  description as published, less the dropped address and an "or", "at" or "to" left dangling before it (bid 160:
  "at (952)953-2426."). `migrations/0027_dropped_address_leftovers.sql` fixed bids 159, 160 and 164 stored before.
- The `Bid Postings in Official Newspaper` category holds notices, not bids; flag them by category.
- Honor `Crawl-delay: 10` in production.
