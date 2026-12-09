# City of Lakeville Bid Postings

Created: 2026-12-06 · Last updated: 2026-12-08

The City of Lakeville has a CivicPlus Bids module ("Bid Postings") on its own site, but uses it rarely: 2 bids
in all on 2026-12-06, both Public Works and closed. Its road and utility contracts and awardees (67) are in
`connex`. Registry entry: `lakeville-bids`.

- List <https://www.lakevillemn.gov/bids.aspx> ("There are no open bid postings at this time.") and
  <https://www.lakevillemn.gov/bids.aspx?CatID=showStatus&txtSort=Category&showAllBids=on>.
- Detail `bids.aspx?bidID=<id>`; documents `/DocumentCenter/View/<id>`.
- Same module and markup as `washington-county-bids` and `maple-grove-bids` (`docs/sources/maple-grove-bids.md`),
  so one CivicPlus Bids parser serves all three.

## Terms

- Footer of the [copyright page](https://www.lakevillemn.gov/site/copyright): "All content © 2006-2026
  Lakeville, MN and its representatives. All rights reserved." No other terms, and no clause on bots or reuse.
- `robots.txt`: the CivicPlus default with `Crawl-delay: 10`; the group naming AI and SEO crawlers
  (`ClaudeBot` and others) disallows `/bids.aspx` and `/Bids.aspx`.
- Plain HTTP gets 200; no bot check.

Result: `automation_allowed: unclear`, `cost_model: free`, `status: verified`, priority 3 (almost unused;
`connex` carries the city's construction contracts).

## Fields

Detail has a `Bid Number` row (`26-11`) that Maple Grove's lacks, then `Bid Title`, `Category`
(`Public Works`), `Status`, `Description`, `Publication Date/Time` (`1/16/2026 12:00 AM`), `Closing Date/Time`
(`2/5/2026 10:30 AM`) and `Related Documents` (`/DocumentCenter/View/18506`). No awardee.

## Size and freshness

0 open, 2 in all (bidIDs 1 and 2, 2026). Incremental: the all-bids list daily (one small page); detail for new
`bidID`s.

## Ingestion

`src/ingest/lakeville-bids.ts`, through the shared `src/ingest/civicplus-bids.ts` (see
`docs/sources/washington-county-bids.md`), runs daily with the 10-second crawl delay: it reads the all-bids list,
marks bids gone from it removed, and reads the detail page of every bid that is new, came back, is open, or whose
list row changed. The `Bid Number` row goes to `agency_number`. Each bid is stored with `city_name` Lakeville and `county_fips` 27037 (Dakota). No awards are read.
