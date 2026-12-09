# Washington County Bids

Created: 2026-12-06 · Last updated: 2026-12-08

Washington County posts its bids and requests for proposals (Public Works construction, facilities services,
equipment auction notices) in the CivicPlus Bids module on its own site:
<https://washingtoncountymn.gov/bids.aspx>. Registry entry: `washington-county-bids`.

## Terms

- `washingtoncountymn.gov/robots.txt` is the CivicPlus default, the same file as Anoka County's
  (`docs/sources/anoka-county-bids.md`): group `User-agent: *` disallows admin, search, map, RSS and calendar
  paths with `Crawl-delay: 10`; a second group naming AI and SEO crawlers (`GPTBot`, `ClaudeBot`, `CCBot` and
  others) also disallows `/bids.aspx`.
- Footer of the [copyright page](https://washingtoncountymn.gov/site/copyright): "All content © 2006-2026
  Washington County, MN and its representatives. All rights reserved." No other site terms, and no clause on bots
  or reuse.
- Plain HTTP gets 200; no bot check.

Result: `automation_allowed: unclear` (robots.txt disallows `/bids.aspx` for named crawlers, and "All rights
reserved" with no reuse grant), `status: verified`, priority 1 (Public Works construction bids with 14 years of
history).

## Endpoints

| Endpoint                                                          | Use                                 |
| ----------------------------------------------------------------- | ----------------------------------- |
| `GET /bids.aspx`                                                  | Open bids grouped by category, HTML |
| `GET /bids.aspx?CatID=showStatus&txtSort=Category&showAllBids=on` | Open, closed and cancelled bids     |
| `GET /bids.aspx?bidID=<id>`                                       | One bid, HTML                       |
| `GET /DocumentCenter/View/<id>`                                   | Bid document PDF                    |

`txtSort` also takes `Title`, `Date`, `BidNumberAsc` and `BidNumberDesc`; `CatID` takes a category id. No
paging: the all-bids list is one 750 KB page. The module's RSS link (`/RSSFeed.aspx?ModID=76`) returned the
site's page feed, not bids.

## Fields

List: `div.bidsHeader` gives the category name and count; each `div.listItemsRow.bid` has the title link
(`bidID`, the key), a summary cut at about 150 characters, `Status` (`Open`, `Closed`, `Cancelled`) and
`Closes` (`M/D/YYYY h:mm AM`, or text such as `Upon Contract`).

Detail (`table summary="Bid details"` and `table summary="Bid Details"`): `Bid Title`, `Category`, `Status`,
`Description` (HTML), `Publication Date/Time`, `Publication Information` (the newspaper), `Closing Date/Time`,
and `Related Documents` (links to `/DocumentCenter/View/<id>`). No bid number, contact or awardee fields were
seen.

## Size and freshness

7 open bids and 810 in all (back to 2012) on 2026-12-06. New bids a few times a month.

## Ingestion

`src/ingest/washington-county-bids.ts`, through the shared `src/ingest/civicplus-bids.ts`, runs daily: it reads
the all-bids list, marks bids gone from it removed, then reads the detail page of every bid that is new, came
back, is open, or whose list title, status or closing changed. Open bids go first, then the highest `bidID`s.
Each bid gets `city_name` and `county_fips` from its site config (here no city and Washington County, 27163); a city site gives its city and the county it lies in, or mostly lies in. It waits 10 seconds between requests and reads at most 40 details a tick, so the first load of about 800
bids takes about 20 hourly ticks. Dates are Central wall-clock times stored as UTC; a closing that is not a
date (`Upon Contract`) goes to `due_text`. A bid whose detail page answers 404 is stored from its list row. On
sites whose detail has a `Bid Number` row (Lakeville, Blaine, St. Cloud, Apple Valley), it goes to `agency_number`. A
QuestCDN id (`Bid ID Number` in `Plan & Spec Available`, else `eBidDoc #`, `QuestCDN project number` or `Quest CDN
project number is` in the description) goes to `questcdn_id`. A list row may carry a `Bid No.` line under its title (Blaine, St. Cloud); the detail's
`Bid Number` is used instead. A bid listed under several categories (St. Cloud) is read once. Description text
drops `<script>` and `<noscript>` blocks (CivicPlus hides emails behind `document.write`). The type is `rfp`,
`rfq` or `rfi` when the title or category names one (`RFP`, `Request(s) for Proposals`), else `bid`.

## Quirks

- Categories include non-bid notices ("Vendor Information", equipment auctions under Minn. Stat. 373.01 that
  point to mnbid.mn.gov); ingestion skips the `Vendor Information` category and titles starting
  `Equipment for Auction`.
- `Crawl-delay: 10` is honored.
