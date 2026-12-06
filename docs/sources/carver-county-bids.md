# Carver County Bids

Created: 2026-12-06 · Last updated: 2026-12-06

Carver County posts its bids and requests for proposals (mostly Public Works road, bridge and parks
construction, plus IT and facilities) with the Granicus OpenCities RFP component on its own site:
<https://www.carvercountymn.gov/government/requests-for-bids-and-proposals>. Registry entry:
`carver-county-bids`.

## Terms

- Plain HTTP (`curl` with a browser user agent) and `pnpm capture` (headless Chrome) get 403 "Access Denied"
  from Akamai (`errors.edgesuite.net`). A Playwright CLI browser reads every page.
- `robots.txt` (read in the browser) disallows only `/sys/sso*`, `/admin`, `/scripts` and `*.asmx` for
  `User-agent: *`, and everything for Baiduspider and Yandex. The bid pages are allowed.
- [Privacy page](https://www.carvercountymn.gov/government/privacy): "Neither Carver County, nor any agency,
  officer or employee of the county warrants the accuracy, reliability or timeliness of any information
  published on the website." No clause on bots, scraping or reuse, and no copyright grant.
- The list page says: "This page is the official publication for transportation projects, bids, and related
  legal notices."

Result: `automation_allowed: unclear` (no reuse terms, and the Akamai block means a Worker cannot fetch it
without evading bot protection), `status: needs-human` per the bot-check DECISION in `docs/progress.md`,
priority 1 (county road and bridge construction).

## Endpoints

| Endpoint                                                                 | Use                                    |
| ------------------------------------------------------------------------ | -------------------------------------- |
| `GET /government/requests-for-bids-and-proposals`                        | Open bids table (empty on 2026-12-06)  |
| `GET /government/requests-for-bids-and-proposals/rfp-archive`            | Closed, awarded and canceled bids      |
| `GET /government/requests-for-bids-and-proposals/rfp-archive/-npage-<n>` | Archive page n, 20 rows a page         |
| `GET /Home/Components/RFP/RFP/<rfpId>/3369`                              | One bid, HTML                          |
| `GET /home/showpublisheddocument/<docId>/<version>`                      | Ad for bid and other documents (PDF)   |

The list also sorts with `/-sortn-<RFPNumber|RFPTitle|RFPStarting|RFPClosing|RFPStatus>/-sortd-<asc|desc>`
path segments; the Categories, Departments, Bids (Closed, Awarded, Canceled) and Years dropdowns filter it.
No JSON endpoint: the table is server-rendered HTML. Bidders get plans and submit bids in RTVision's Connex
and OneOffice with bidVAULT (<https://connex.rtvision.com/contracts/out-for-bid>), which needs an account
to download.

## Fields

List row: `RFP Number` (often blank; else a county project number such as `CP 24-6905` or `SAP 010-611-023`),
`Title` (link with `rfpId`, the key), `Starting` and `Closing` (`MM/DD/YYYY h:mm AM`, time sometimes
missing), `Status` (`Closed`, `Awarded`, `Canceled`, or open).

Detail: `h2.detail-title`, then `ul.detail-list` with `Department`, `Category` (some), `RFP Number` (when
set), `Start Date` and `Close Date`; `div.detail-content` is free HTML with location, type of work, contact
and links to `showpublisheddocument` PDFs or SharePoint folders. No awardee or amount fields.

## Size and freshness

0 open and about 60 archived bids (3 pages of 20, years 2022 to 2026) on 2026-12-06; a few new bids a month
in the construction season. Incremental: fetch the open list and archive page 1 daily and the detail for new
`rfpId`s.

## Quirks

- Project managers' names and emails appear in the detail text; store them as published.
- Some details are pre-advertisement meeting notices, not bids.
