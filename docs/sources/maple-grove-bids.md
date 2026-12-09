# City of Maple Grove Bids

Created: 2026-12-06 · Last updated: 2026-12-08

The City of Maple Grove posts its construction bids and requests for qualifications in the CivicPlus Bids
module on its own site, and updates each one when the council awards it, often with the bid results: every
bidder and amount. Plans, specs and plan holders are on QuestCDN. Registry entry: `maple-grove-bids`.

- List <https://www.maplegrovemn.gov/bids.aspx> (open bids) and
  <https://www.maplegrovemn.gov/bids.aspx?CatID=showStatus&txtSort=Category&showAllBids=on> (all bids).
- Detail `bids.aspx?bidID=<id>`.
- Same module and markup as `washington-county-bids` and `anoka-county-bids` (`docs/sources/washington-county-bids.md`).

## Terms

- Footer of the [copyright page](https://www.maplegrovemn.gov/site/copyright): "All content © 2006-2026 Maple
  Grove, MN and its representatives. All rights reserved." No other site terms, and no clause on bots or reuse.
- `robots.txt`: group `User-agent: *` disallows admin, search, map, RSS and calendar paths with
  `Crawl-delay: 10`; a second group naming AI and SEO crawlers (`GPTBot`, `ClaudeBot`, `CCBot`, `ExaSearchBot`
  and others) also disallows `/bids.aspx` and `/Bids.aspx` as "expensive-endpoint blocks". Baiduspider and
  Yandex are disallowed entirely.
- Plain HTTP gets 200; no bot check.

Result: `automation_allowed: unclear` (robots.txt disallows `/bids.aspx` for named crawlers, and "All rights
reserved" with no reuse grant), `cost_model: free`, `status: verified`, priority 1 (street, utility and
building construction bids with awardees and bid results).

## Endpoints

| Endpoint | Use |
| -------- | --- |
| `GET /bids.aspx` | Open bids grouped by category, HTML |
| `GET /bids.aspx?CatID=showStatus&txtSort=Category&showAllBids=on` | Open, closed and awarded bids |
| `GET /bids.aspx?bidID=<id>` | One bid, HTML |

`txtSort` also takes `Title`, `Date`, `BidNumberAsc` and `BidNumberDesc`. No paging. The RSS feed
(`/RSSFeed.aspx`) is disallowed by robots.txt for named crawlers and was not used.

## Fields

List: `div.bidsHeader` gives the category (`General bid opportunities`) and count; each `div.listItemsRow.bid`
has the title link (`bidID`, the key; title text `"<YY-NN> - <name>"`), a summary cut at about 150 characters,
`Status` (`Open`, `Awarded`) and `Closes` (date or `Upon Contract`).

Detail (`table summary="Bid details"` and `table summary="Bid Details"`):

- `Bid Title`, `Category`, `Status`.
- `Description` (HTML, on awarded bids): award sentence ("At their March 2, 2026 meeting, council awarded a
  contract to Park Construction Company.") and, often, the bid opening date and "apparent low bid results" as
  one `<p>` per bidder: rank, company name, amount (`1 Park Construction Company ... $6,075,483.76`).
- `Publication Date/Time` (`4/22/2026 12:00 AM`), `Closing Date/Time` (a date or `Open Until Contracted`),
  `Bid Opening Information` (free text, `May 21, 2026, 10 a.m.`).
- `Contact Person`: firm and phone (`Stantec<BR>612-712-2000`), usually the city's consulting engineer.
- `Plan & Spec Available` and `Plan Holders List`: `Quest CDN<BR>www.questcdn.com`.

## Size and freshness

3 open and 20 in all (bid numbers 24-15 to 26-21) on 2026-12-06; the all-bids list holds nothing older, so the city seems to delete old bids.
About 20 a year. The list is small enough to reread every detail page daily (see Ingestion).

## Ingestion

`src/ingest/maple-grove-bids.ts`, through the shared `src/ingest/civicplus-bids.ts` (see
`docs/sources/washington-county-bids.md`), runs daily. Unlike Washington County it rereads every listed bid's
detail page each day (about 20, 10 seconds apart), because an award or bid results can be added to the
description without changing the list row. The bid number (`YY-NN` before ` - ` in the title) goes to
`agency_number`. Each bid is stored with `city_name` Maple Grove and `county_fips` 27053 (Hennepin). From the detail description it reads the award sentence ("At their <date> meeting, council
awarded a contract to <awardee>[ in the amount of $<amount>].") into contract_awards (`awarded_on` from the
meeting date, `award_cents`, `award_text`), the bid opening date ("Bid opening was", "bid results of", "Bids
were opened") into `bid_opened_on`, and each line after the first line mentioning "results" that ends in a
dollar amount into award_bidders (rank when printed; "estimate" lines skipped). The awardee and each bidder go
to people_index (`awardee`, `bidder`). When the award changes, its bidders and people_index rows are replaced;
when the description no longer names an award, the award and its people_index rows are marked removed. An award
stays when its bid leaves the list, since the city prunes old bids. Bid results published only as a PDF are not
read.

## Join keys

Bid number (`YY-NN` in the title), awardee and bidder company names (to `dli-licenses` and Part 2 business
names), agency (City of Maple Grove).

## Quirks

- Bidder lines are free text with `&nbsp;` padding; parse rank, name and the trailing `$` amount.
- Closing dates are placeholders on some awarded bids (`2/1/2027 11:59 PM`); trust `Status` over the date.
- Honor `Crawl-delay: 10` in production.
