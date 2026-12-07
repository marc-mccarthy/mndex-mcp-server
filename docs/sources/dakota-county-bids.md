# Dakota County Bids, Proposals and Solicitations

Created: 2026-12-06 · Last updated: 2026-12-07

Dakota County lists its open requests for proposals and quotes (services, parks restoration, IT, facilities
hardware) on its own site: <https://dakotacountymn.gov/businesses/bid-proposals-information>. Requests for bids
for transportation and Facilities Management construction are on QuestCDN instead (groups `7956508` and `6261`),
which MNdex never fetches (`docs/sources/questcdn.md`). Registry entry: `dakota-county-bids`.

## Terms

- `dakotacountymn.gov/robots.txt`: `User-agent: *` with `Disallow:` for `/apps/`, `/bin/`, `/system/`,
  `/api/search`, `/api/finder`, `/api/embed.checkurl.json` and `/api/pagecreator`; the pages and `.model.json`
  exports used here are allowed.
- [Privacy policy](https://dakotacountymn.gov/privacy-policy), "Terms of use": "By visiting the Dakota County
  website, users agree that they will not use the website for any unlawful activity, or use it in a way that
  would violate the following terms and conditions. ... Any use of the website shall comply with all local,
  state and federal laws and regulations."
- Same page, "Disclaimer": "Neither Dakota County, nor any agency, officer, or employee of the county warrants
  the accuracy, reliability or timeliness of any information published on the website ... Any person or entity
  that relies on any information obtained from this website does so at his or her own risk."
- Footer: "© Dakota County, Minnesota". No clause on bots, scraping or reuse.
- Plain HTTP gets 200 for pages and JSON; no bot check.

Result: `automation_allowed: unclear` (no bot ban, but a copyright footer with no reuse grant),
`status: verified`, priority 2 (about 11 open requests, several for contractors).

## Endpoints

The site is Adobe Experience Manager. Each page has a Sling Model JSON export under its content path.

| Endpoint                                                                                               | Use                        |
| ------------------------------------------------------------------------------------------------------ | -------------------------- |
| `GET /businesses/bid-proposals-information`                                                            | Listing page, HTML         |
| `GET /businesses/bid-proposals-information/<slug>`                                                     | One request, HTML          |
| `GET /content/mndakotacountywebsite/us/en/main/businesses/bid-proposals-information.model.json`        | Listing as JSON            |
| `GET /content/mndakotacountywebsite/us/en/main/businesses/bid-proposals-information/<slug>.model.json` | One request as JSON        |
| `GET /sitemap.xml`                                                                                     | Every page, incl. requests |
| `GET /content/dam/site/main/documents/purchasing/rfp-documents/<file>`                                 | RFP PDFs and XLSX          |

The short path with `.model.json` (`/businesses/bid-proposals-information.model.json`) returns the HTML page,
not JSON; use the `/content/mndakotacountywebsite/us/en/main/` path. No paging; the listing is one page. The
capture also recorded site plumbing (`/libs/granite/csrf/token.json`, Adobe analytics, DocAccess), not data.

## Fields

Listing: the `mndakotacountywebsite/components/linklist` component under "Open requests" has `items[]`, each
with `id`, `path` (content path, the key), `link.url`, `title`, `description` (one-sentence summary) and
`lastModified` (epoch ms).

Detail: `title` (often prefixed `RFP - `), `description`, `lastModifiedDate` (epoch ms), and
`mndakotacountywebsite/components/richtext` components whose `text` HTML holds the summary, `Proposals due:` (or
`Quotes due:`) date in prose without a year, the contact person and email, and links to the RFP documents.

## Size and freshness

11 open requests on 2026-12-06 (plus a "Newspaper legal notices" page); edits several times a week. Closed
requests drop off the listing and the sitemap, so there is no archive and no awardees. Ingestion fetches the
listing JSON and every listed request's JSON daily (about a dozen requests), and marks `removed_at` when an item
leaves the list.

## Quirks

- Due dates have no year (`Dec. 15`); infer it from `lastModified`.
- Descriptions and body text carry zero-width spaces (inside "Dakota"); strip them.
- Contact names and emails are county staff, stored as published.
- Components nest under `:items` at varying depths, so `src/ingest/dakota-county-bids.ts` finds them anywhere in
  the export by `:type`. The link list also holds a "Newspaper legal notices" page, which is not a request and is
  skipped.
