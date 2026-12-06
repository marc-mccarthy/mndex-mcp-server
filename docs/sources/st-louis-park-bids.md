# City of St. Louis Park Legal Notices (bids and RFPs)

Created: 2026-12-06 · Last updated: 2026-12-06

The City of St. Louis Park posts every legal notice, including advertisements for bids and requests for
proposals, as one table on its Granicus OpenCities site. Each row links a PDF. Registry entry:
`st-louis-park-bids`.

- Page <https://www.stlouisparkmn.gov/Government/Legal-Notices>: "All legal notices, including requests for
  proposal, public hearing notices and notices related to city ordinances, are posted to this page." On
  2026-12-06 it held 42 rows from May 28 to Dec. 3, 2026, newest first: 3 advertisements for bids, 4 requests
  for proposals, the rest hearings, ordinances, elections and nuisance declarations.
- The Engineering Bid Notices page (`/Government/Departments-Divisions/Engineering/Bid-Notices`) says bids
  over $175,000 are advertised, sends contractors to OneOffice (`https://mn-ci-st-louis-park.app.rtvision.com/`,
  the BidVAULT plan room; not evaluated, never fetched) for specifications and tabulations, and to this page for
  current opportunities. The older `/business/bid-notices` URL is now a "Page Not Found".
- Akamai returns 403 to plain HTTP and curl, for the page and its PDFs; a Playwright browser reads both (the
  Advertisement for Bids PDF returned 200 `application/pdf`, 158,285 bytes, from a `fetch()` inside the page).
  The table renders server-side; the capture saw no JSON call.

## Terms

- Footer: "© 2026 City of St. Louis Park, MN". The [Policies](https://www.stlouisparkmn.gov/Government/Policies)
  page (text in `samples/st-louis-park-bids/policies.txt`) has no terms of use or reuse clause. Its "Security
  (website)" policy: "our website uses software programs to monitor and measure network traffic, as well as
  identify illegal or unauthorized use (attempts to upload or change information or otherwise cause damage)."
  Reading pages is not named.
- `robots.txt` (read in a browser): for all agents it disallows `/careers`, `/Sitemap`, `/Minutes-and-agenda`,
  sandbox and template pages; the Legal Notices page and `/files/` are allowed.

Result: `automation_allowed: unclear` (no reuse terms, and Akamai blocks non-browser clients), `cost_model:
free`, `status: verified`, priority 2 (every city bid and RFP is announced here, with a title and date, but the
details are in PDFs).

## Fields

Per table row (`<tr>` in the page's one table, columns Date, Legal notice, Information):

| Field | Source in HTML | Example |
| ----- | -------------- | ------- |
| published | first `<td>`, free text; may name two dates ("July 30 and Aug. 13, 2026") | Nov. 26, 2026 |
| notice_type | link text before the file-info span | Advertisement for bids |
| pdf_url | link `href`, relative, under `/files/assets/main/v/<n>/administration/documents/legal-notices/` | `.../0010001-advertisement-for-bids_jason-eisold.pdf` |
| pdf_title | link `title`, a longer description (on all 42 rows) | Advertisement for bids for City Hall Window Replacement and Electrical Upgrade project. |
| pdf_size | `span.file-info` | (PDF, 155KB) |
| description | third `<td>` | 2027 City Hall Window Replacement and Electrical Upgrade |

Keep only rows whose notice_type is an advertisement for bids, request for proposals, qualifications or quotes.
The PDF holds the deadline, scope and plan room; it was not saved (see the registry notes). No awardees.

## Size and freshness

About 7 bid or RFP rows in six months, so roughly 15 a year; the table keeps about six months. Incremental:
fetch the page daily; key by PDF path; mark rows that disappear as removed (they age off, so removal means
expired, not cancelled). Join keys: project title, agency. St. Louis Park is not among the agencies `connex`
lists by count.
