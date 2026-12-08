# Anoka County Bids and Proposals

Created: 2026-12-06 · Last updated: 2026-12-07

Anoka County lists its formal bids and proposals, and the awards that followed, on its own CivicPlus site.
Registry entry: `anoka-county-bids`.

- Purchasing page <https://www.anokacountymn.gov/288/Current-Bids-and-Proposals>: a "Current Solicitations"
  table and an "Awarded Solicitations" table with the awardee and amount. Bid documents are on Public Purchase
  (`docs/sources/public-purchase.md`) or by email from the named county contact.
- Highway Department page <https://www.anokacountymn.gov/338/Advertisements-for-Bid>: highway construction bid
  openings with a project number and an advertisement PDF; plans are on QuestCDN (group `6091`), which MNdex
  never fetches (`docs/sources/questcdn.md`).
- The CivicPlus Bids module (`/Bids.aspx`) is unused: "There are no open bid postings at this time."

## Terms

- `www.anokacountymn.gov/robots.txt`, group `User-agent: *`: `Disallow:` for admin, search, map, RSS and
  calendar paths, `Crawl-delay: 10`. A second group naming AI and SEO crawlers (`GPTBot`, `ClaudeBot`,
  `CCBot` and others) also disallows `/bids.aspx`, `/rssfeed.aspx` and `/calendar.aspx`. The pages used here
  (`/288`, `/338`) are allowed for all.
- Footer of the [copyright page](https://www.anokacountymn.gov/site/copyright): "All content © 2006-2026 Anoka
  County, MN and its representatives. All rights reserved." No other site terms, and no clause on bots or reuse.
- Plain HTTP gets 200; no bot check.

Result: `automation_allowed: unclear` ("All rights reserved" with no reuse grant), `status: verified`,
priority 1 (the only metro county so far that publishes awardees and amounts).

## Endpoints

| Endpoint                                          | Use                                                |
| ------------------------------------------------- | -------------------------------------------------- |
| `GET /288/Current-Bids-and-Proposals` (or `/288`) | Current and awarded solicitations, two HTML tables |
| `GET /338/Advertisements-for-Bid`                 | Highway bid openings, HTML                         |
| `GET /DocumentCenter/View/<id>`                   | Advertisement for bid PDF                          |
| `GET /Bids.aspx?CatID=showStatus&showAllBids=on`  | CivicPlus Bids module, empty                       |

No JSON and no paging; each page holds everything. Honor `Crawl-delay: 10` in production.

## Fields

Current Solicitations table, columns by `data-th`: `Bid#` (`2026-22`, or `N/A` for letters of interest),
`Description` (HTML: bold title with an `RFP -`, `RFB -` or `LOI –` prefix, authorized representative email,
pre-bid meeting and due time in prose, whether it is on Public Purchase), `Opening Date` (`MM/DD/YYYY`).

Awarded Solicitations table: `Bid #`, `Description` (title), `Awarded To` (company name, blank, or a note such as
"No Award - Bids rejected"), `Award Amount (if available)` (text such as `$387,000.00`, often blank).

Highway bids: one `<li class="InfoAdvanced">` per opening with the date and time, project number (`SP 002-607-029`),
city, and a link titled with the location to the advertisement PDF. The page's other widgets (the department logo,
name, address, phone and email; seen 2026-12-07) use the same `InfoAdvanced` list markup.

`Bid#` is the key for county solicitations; the project number for highway bids.

## Size and freshness

10 current solicitations, 34 awarded (2025-01 to 2026-16) and 1 highway bid on 2026-12-06. The tables change a
few times a month; awarded rows go back to bid 2025-01. Incremental: fetch both pages daily, diff rows by
`Bid#`, and mark `removed_at` when a row drops out.

## Quirks

- Current rows stay after their opening date until moved to Awarded, so "current" is not "open"; compare
  `Opening Date` to today.
- Email links are broken relative links (`/288/<email>`); read the email from the link text.
- Typos in prose dates ("November 12, 20263"); trust `Opening Date` instead.
- Award amounts are free text with typos (`$2,094.195`); store the text and a parsed number when it parses.
- Awardee names are companies, stored as published; they can join to `dli-licenses` and Part 2 businesses by
  name only.
- An awarded row with a blank `Awarded To` (2026-16) is stored as status `awarded` with no contract_awards row:
  the county lists it as awarded but has not printed the awardee.

## Ingestion

`src/ingest/anoka-county-bids.ts` reads both pages daily, 10 seconds apart. Record ids: `Bid#`, `N/A:<title>`
for letters of interest, `SP <number>` for highway bids. A bid in both tables is taken as awarded, and keeps the
description, due time and contact stored from its current row. Each `Awarded To` line is one contract_awards row
(`<bid>:<n>`, the trailing `(branch)` note dropped from the name); amounts pair by line only when the counts
match, and `award_text` keeps both cells. Due times come from the last "no later than 3:00 PM" in the prose on the
`Opening Date`, else the date alone. A highway list item is a bid when it names a project number or starts with a
letting day (`Tuesday, January 12, 2027`); other items are the page's widgets and are left out. A bid entry with no
project number or no advertisement link is skipped and counted in `rows_skipped`; one that still names its project
number keeps its stored bid from being marked removed. When that is more than half of the highway entries, the run
fails. A highway page with no bid entries at all keeps every stored highway bid (`SP ...`) instead of marking them
removed, since that may be a changed layout rather than an empty letting list.
