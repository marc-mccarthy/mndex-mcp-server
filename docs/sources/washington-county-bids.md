# Washington County Bids

Created: 2026-12-06 · Last updated: 2026-12-06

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

7 open bids and 810 in all (back to 2012) on 2026-12-06. New bids a few times a month. Incremental: fetch
`/bids.aspx` daily, fetch the detail for new `bidID`s and for any whose status or closing changed; a weekly
all-bids fetch catches status changes after a bid leaves the open list.

## Quirks

- Categories include non-bid notices ("Vendor Information", equipment auctions under Minn. Stat. 373.01 that
  point to mnbid.mn.gov); filter by title or category if only bids are wanted.
- Honor `Crawl-delay: 10` in production.
