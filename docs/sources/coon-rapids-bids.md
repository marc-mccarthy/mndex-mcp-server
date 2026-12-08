# City of Coon Rapids Requests for Proposals

Created: 2026-12-06 · Last updated: 2026-12-07

The City of Coon Rapids posts Requests for Quotations or Proposals on a CivicPlus content page, filled by a
News Flash widget (category "Request for Proposals"). Construction bids go to the city's QuestCDN "Bid
Opportunities Portal" (group 7163, listed in `docs/sources/questcdn.md`; never fetched). Registry entry:
`coon-rapids-bids`.

- Page <https://www.coonrapidsmn.gov/1150/Request-for-ProposalsQuotations>: "The City of Coon Rapids posts
  Requests for Quotations or Proposals on an on-going basis throughout the year. Find the latest requests
  listed below. PLEASE NOTE: If you do not see anything listed below, it means we do not have any requests at
  this time." On 2026-12-06 the widget was empty (0 requests).
- The News Flash widget (`data-widget-controller-path="/NewsFlash/Widget"`) renders server-side in the page
  HTML; no JSON call was seen in the capture. The "Request for Proposals" category has no RSS feed on
  `/rss.aspx` while it is empty, and `/CivicAlerts.aspx` (redirects to `/m/newsflash`) lists no RFP item.
- RFP documents are Document Center PDFs, `/DocumentCenter/View/<id>`. The site search found one from 2026:
  "Aging In Place Solicitation for Proposals 2026 (PDF)" (`/DocumentCenter/View/20622`, posted July 15, 2026,
  deadline August 14, 2026).
- The Purchasing page (`/872/Purchasing`) points vendors to this page and to "Notify Me" email alerts for the
  News Flash category (a form; never submitted).

## Terms

- [Copyright page](https://www.coonrapidsmn.gov/copyright): "© 2006-2026 Coon Rapids, MN and its
  representatives. All rights reserved." No terms of use, reuse or bot clause.
- `robots.txt`: `Crawl-delay: 10`; for all agents it disallows `/Search`, `/rss.aspx` and other module paths;
  the group naming AI and SEO crawlers (`ClaudeBot` and others) also disallows `/bids.aspx`, `/RSSFeed.aspx`
  and `/CivicAlerts.aspx`. The RFP page itself is allowed.
- Plain HTTP gets 200; no bot check.

Result: `automation_allowed: unclear` (all rights reserved, no reuse terms), `cost_model: free`,
`status: verified`, priority 3 (RFPs are occasional and none were open; construction bids on QuestCDN).

## Fields

Per News Flash item: title, short summary and a link to the item (`/CivicAlerts.aspx?AID=<id>`) or its Document
Center PDF. The widget prints no posted date. The RFP widget was empty on 2026-12-06 and 2026-12-07, so the item
markup comes from the same widget on the home page (`samples/coon-rapids-bids/home-news-flash.html`):
`li.widgetItem` > `h2.widgetTitle a`, then `div.widgetDesc` with a "Read on..." link. Due date and scope are in the
linked item or PDF; ingestion reads a deadline from the summary only when it carries a year.

## Size and freshness

0 open on 2026-12-06; a few RFPs a year. Incremental: fetch the one page daily; key by item or Document Center
id, mark entries that disappear as removed. Coon Rapids is not among the agencies `connex` lists by count.
