# City of Blaine Bid Postings

Created: 2026-12-06 · Last updated: 2026-12-10

The City of Blaine posts bids and RFPs in a CivicPlus Bids module ("Bid Postings") on its own site: 6 in all
on 2026-12-06 (bidIDs 74 to 79, Nov 2024 to Jun 2026), none open. Most are service RFPs and EDA programs; the
one Public Works bid (tree removal, `26-30`) also sat on QuestCDN (Bid ID 10145762). Blaine has no awards in
`connex`. Registry entry: `blaine-bids`.

- List <https://www.blainemn.gov/bids.aspx> ("There are no open bid postings at this time.") and
  <https://www.blainemn.gov/bids.aspx?CatID=showStatus&txtSort=Category&showAllBids=on>, grouped by category
  (Communications, Community Development, Public Works).
- Detail `bids.aspx?bidID=<id>`; documents `/DocumentCenter/View/<id>`.
- Same module and markup as `maple-grove-bids` and `lakeville-bids` (`docs/sources/maple-grove-bids.md`), so
  one CivicPlus Bids parser serves them all.

## Terms

- Footer of the [copyright page](https://www.blainemn.gov/site/copyright): "All content © 2006-2026 Blaine, MN
  and its representatives. All rights reserved." No other terms, and no clause on bots or reuse.
- `robots.txt`: the CivicPlus default with `Crawl-delay: 10`; the group naming AI and SEO crawlers
  (`ClaudeBot` and others) disallows `/bids.aspx` and `/Bids.aspx`.
- Plain HTTP gets 200; no bot check.

Result: `automation_allowed: unclear`, `cost_model: free`, `status: verified`, priority 3 (few postings, and
construction plans sit on QuestCDN).

## Fields

List rows: title, an optional `Bid No.`, a teaser, status and close time, under a category header. Detail:
`Bid Number` (`26-30`, or a date-like `20250421`), `Bid Title`, `Category`, `Status`, `Bid Recipient` (a city
staff member), `Description` (HTML, often the full advertisement), `Publication Date/Time`
(`4/10/2026 12:00 AM`), `Publication Information` (`QuestCDN.com and Blaine Life Paper (4/10/26)`),
`Closing Date/Time`, `Submittal Information`, `Contact Person` (name, department, email, phone),
`Download Available`, `Fee` (`25.00`) and `Plan & Spec Available` (free text with the QuestCDN Bid ID). No
awardee.

## Size and freshness

0 open, 6 in all on 2026-12-06. Incremental: the all-bids list daily (one small page); detail for new `bidID`s.

## Ingestion

`src/ingest/blaine-bids.ts`, through the shared `src/ingest/civicplus-bids.ts` (see
`docs/sources/washington-county-bids.md`), runs daily with the 10-second crawl delay. The `Bid Number` row goes to
`agency_number`, the QuestCDN id (`Bid ID Number` in `Plan & Spec Available`, else `eBidDoc #` or `eBiDoc #` in the
description) to `questcdn_id`. The description's `document.write` email script and its `<noscript>` warning are
dropped, and so is an "or", "at" or "to" the address leaves dangling before punctuation (`htmlToText` in
`src/ingest/civicplus-bids.ts`: "2426 or ." reads "2426."). Each bid is stored with `city_name` Blaine and `county_fips` 27003 (Anoka); a small part of Blaine lies in Ramsey County. No awards are read.
