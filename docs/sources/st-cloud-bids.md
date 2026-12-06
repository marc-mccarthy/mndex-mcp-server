# City of St. Cloud Bid Postings

Created: 2026-12-06 · Last updated: 2026-12-06

The City of St. Cloud posts its bids and RFPs in a CivicPlus Bids module ("Bid Postings") on its own site: 311
in all on 2026-12-06 (2012 to 12/4/2026), none open, 1 marked Awarded and the rest Closed. Categories: City
Facilities, Fire Department, Parks Department, Public Utilities Projects, Public Works, Requests for
Proposals/Qualifications, River's Edge Convention Center, Road Construction Projects, Whitney Senior Center. A
bid may sit in more than one category. Registry entry: `st-cloud-bids`.

- List <https://www.ci.stcloud.mn.us/bids.aspx> and the all-bids list
  <https://www.ci.stcloud.mn.us/bids.aspx?CatID=showStatus&txtSort=Category&showAllBids=on>, grouped by
  category; `?CatID=All&txtSort=BidNumberDesc&showAllBids=on` gives one flat list ("311 Bids").
- Detail `bids.aspx?bidID=<id>`; documents `/DocumentCenter/View/<id>`.
- Same module and markup as `maple-grove-bids` (`docs/sources/maple-grove-bids.md`), so one CivicPlus Bids
  parser serves them.
- 34 of the 311 bids carry a `Bid No.`; all but one (`PROJECT NO. 1425`) are QuestCDN project numbers
  (`8115634` to `10263699`), and the description sends bidders to the city's QuestCDN plan room (group 7707,
  listed in `docs/sources/questcdn.md`; never fetched). Those bids join to their QuestCDN posting by that number.

## Terms

- Footer of the [copyright page](https://www.ci.stcloud.mn.us/copyright): "© 2006-2026 St. Cloud, MN and its
  representatives. All rights reserved."
- The [disclaimer page](https://www.ci.stcloud.mn.us/755/Disclaimer---Accuracy-of-Information): "the city does
  not guarantee the accuracy of the information provided on this site", plus a links policy. No clause on
  reuse or bots.
- `robots.txt`: `Crawl-delay: 10` for all; the group naming AI and SEO crawlers (`ClaudeBot` and others)
  disallows `/bids.aspx` and `/Bids.aspx`.
- Plain HTTP gets 200; no bot check.

Result: `automation_allowed: unclear`, `cost_model: free`, `status: verified`, priority 2 (a long history of
construction bids with QuestCDN numbers, but no awardees or bidder lists).

## Fields

List rows: title, an optional `Bid No.`, a teaser, status (`Closed`, `Awarded`) and close time, under a
category header with a count. Detail: `Bid Number`, `Bid Title`, `Category`, `Status`, `Description` (HTML,
the full advertisement), `Publication Date/Time` (`6/26/2026 1:15 PM`), `Closing Date/Time`,
`Submittal Information` (`Sealed Envelope Only`) and `Contact Person` (name and city address, `<BR>`
separated). No awardee or bidder list.

## Size and freshness

0 open, 311 in all on 2026-12-06; the latest closed 12/4/2026. Incremental: the flat all-bids list daily (one
page, about 1 MB); detail for new `bidID`s.
