# City of Brooklyn Park Bids and RFPs

Created: 2026-12-06 · Last updated: 2026-12-07

The City of Brooklyn Park (WordPress) has one Bids and RFPs page: a button to its QuestCDN plan room for
construction projects, and an "Other projects" table of service and goods solicitations with a closing date
and PDF links. Registry entry: `brooklyn-park-bids`.

- Page <https://www.brooklynpark.org/city-information/bids-rfps/> (WordPress page id 2121).
- The same content as JSON from the WordPress REST API:
  `https://www.brooklynpark.org/wp-json/wp/v2/pages?slug=bids-rfps&_fields=id,modified,link,content`.
- Construction bids: QuestCDN plan room `https://qcpi.questcdn.com/cdn/posting/?group=7073&provider=7073&yr=1`
  (QuestCDN terms ban bots; never fetched, see `docs/sources/questcdn.md`). Road and utility awards (33) are
  in `connex`.

## Terms

- [Terms of use](https://www.brooklynpark.org/terms-of-use/), "Copyright notice": "All text and images are
  property of the City of Brooklyn Park, Minnesota unless otherwise noted. All rights reserved. Any reuse or
  republishing of the text or images on this site without prior written consent of the City of Brooklyn Park,
  Minnesota is prohibited." No clause on bots, scraping or automated access.
- `robots.txt`: `User-agent: *` disallows only event-calendar paths (`/events/*/page/`, `/events/map/`,
  `/events/list/`, `?tribe-bar-date=`, `?eventDisplay=`, `?posts_per_page=`). The page and `/wp-json/` are
  allowed. The API answers with `x-robots-tag: noindex`.

Result: `automation_allowed: unclear` (reuse needs written consent, but no ban on bots or on commercial use by
name, the same reading as `minneapolis-bids`), `cost_model: free`, `status: verified`, priority 2 (a few
service RFPs a year; construction is on QuestCDN and in `connex`).

## Endpoints

| Endpoint | Use |
| -------- | --- |
| `GET /city-information/bids-rfps/` | The page, HTML |
| `GET /wp-json/wp/v2/pages?slug=bids-rfps` | The page as JSON: `id`, `modified` (local time), `link`, `content.rendered` |
| `GET /wp-content/uploads/<yyyy>/<mm>/<file>.pdf` | Bid packets and addenda |

One page, no paging (`x-wp-total: 1`). `_fields` trims the response.

## Fields

The `content.rendered` HTML holds one `<table>`; the first row is the header (`Name`, `Closing Date`,
`More Information (PDF)`). Each later row:

- `name`: first cell text (`Community Development Software System`).
- `closing_date`: second cell, `M/D/YYYY` (`11/17/2026`), no time.
- `documents`: links in the third cell; the first is the packet ("Learn more"), the rest addenda
  ("View addendum #1"). The upload path gives the posting month.

No solicitation number, no awards, no bidders.

## Size and freshness

3 rows on 2026-12-06, all closed (closing dates 11/4 to 11/20/2026), page `modified` 2026-11-10. So rows stay
after they close until staff edit the page. Incremental: fetch the JSON daily and upsert every row by name and
packet URL (one request, and rows must close as days pass, so an unchanged `modified` is not skipped); a row
gone from the table gets `removed_at`.

## Quirks

- Closed rows stay listed; use the closing date, not presence, for "open".
- Construction bids never appear in the table, only behind the QuestCDN button.
