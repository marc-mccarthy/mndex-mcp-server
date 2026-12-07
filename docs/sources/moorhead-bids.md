# Moorhead Bids and RFPs

Created: 2026-12-06 · Last updated: 2026-12-07

Requests for proposals and quotes from City of Moorhead departments, posted on the
[Bids and Procurement](https://www.moorheadmn.gov/business-development/bids-and-procurement/) page.
Registry entry: `moorhead-bids`, status `verified`, priority 3. Permits are `moorhead-permits`.

## Access

GovStack (Umbraco) site, plain HTTP, no bot check. Terms are in `docs/sources/moorhead-permits.md` (CC BY-SA
3.0 for the whole site; robots.txt allows these pages).

- `GET /business-development/bids-and-procurement/`: "Engineering Bids" links QuestCDN
  (`qap.questcdn.com/qap/projects/prj_browse/ipp_prj_browse.html?group=7465&provider=7465`) for current
  bid openings, plans and specifications, addenda, tabulations and plan holders. "Open RFPs" is a news feed
  (`ul.gs-feed-list-news`) of open RFP posts; on 2026-12-06 it showed "There are no open Requests for
  Proposal."
- `GET /business-development/construction-projects/bidrfqrfp-documents-results/`: the same QuestCDN link
  (`qcpi.questcdn.com/cdn/posting/?group=7465&provider=7465`) and the council's designation of the website as
  the official place to publish transportation bid solicitations (Minn. Stat. 331A.12).
- Category feeds `GET /news/rfp-<department>/` for economic-development, engineering, fire,
  parks-and-recreation, planning, police, professional-services, property-maintenance and public-works;
  `rfp-professional-services` showed "No articles were found." on 2026-12-06 (the others were not fetched).
  Feed pages take `?search_field=`, `category=`, `author=`,
  `tags=`, `startDate=` and `endDate=` query params.
- `GET /news/posts/<slug>/`: one RFP. The city deletes it after it closes (`rfp-snow-removal-services` is
  404 now), so ingestion must store each post while it is open.

QuestCDN is `questcdn` (terms forbid scraping, needs-human).

## RFP post fields

From the 2026-08-09 Wayback copy of `/news/posts/rfp-snow-removal-services/`
(`samples/moorhead-bids/rfp-snow-removal-wayback-20260809.html`; the bids page and a filled `/news/` feed are
saved beside it as of 2026-12-07):

| Field | Type | Notes |
| ----- | ---- | ----- |
| title | text | `h1` (`RFP Snow Removal Services`) |
| posted | date | `span.gs-news-details-date` (`July 29, 2026`) |
| body | text | Paragraphs describing the work |
| documents | links | RFP PDF and attachments under `/media/<id>/<name>.pdf` |
| timeline | text list | Closing date and time, council approval date, service term, as free text |

No awardee or result is published on the site.

## Volume and incremental fetch

Web search found six RFPs and RFQs from 2025 and 2026 (snow removal, asphalt materials, asphalt emulsions,
native prairie maintenance, an airport A/E RFQ and a demolition RFQ). Fetch the bids page daily, fetch each
new post in the Open RFPs feed, upsert by post URL with content_hash, and set removed_at when a post leaves
the feed.

## Join keys

Post URL and title; agency City of Moorhead. No bid number.
