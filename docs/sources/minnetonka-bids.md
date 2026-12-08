# City of Minnetonka Bid Postings

Created: 2026-12-06 · Last updated: 2026-12-07

The City of Minnetonka lists its open construction bids on one Granicus (Vision) content page, as accordion
items holding the full Advertisement for Bids. Bids are submitted on QuestCDN, which the page names by bid
document number. Registry entry: `minnetonka-bids`.

- Page <https://www.minnetonkamn.gov/services/projects/bid-postings>: "The City of Minnetonka uses QuestCDN to
  manage project bids. ... Please note: this page is provided as a courtesy to the public, and is not the legal
  posting of bids." On 2026-12-06 the "Active Bids" accordion said "None at this time."
- Akamai returns 403 to plain HTTP and to `curl -I`; a Playwright browser reads the site. The accordion renders
  server-side in the page HTML; the capture saw no JSON call.
- The Wayback Machine has 12 distinct copies since 2022 (`web.archive.org/cdx/search/cdx?url=minnetonkamn.gov/services/projects/bid-postings`).
  The 2026-03-14 copy (`samples/minnetonka-bids/bid-postings-wayback-20260314.html`) lists two open bids, which
  show the item shape.
- The page has an email and SMS "Subscribe" form for bid postings (never submitted).

## Terms

- [Privacy policy](https://www.minnetonkamn.gov/government/contact-us/privacy-policy): covers only personal
  information collected from visitors; it cites the Minnesota Government Data Practices Act. No terms of use,
  copyright notice, reuse or bot clause on the page or in the footer.
- `robots.txt` (read in a browser): for all agents it disallows only `/scripts`, `/admin` and `*.asmx` (in every
  letter case), and everything for Baiduspider and Yandex. The bid page is allowed.

Result: `automation_allowed: unclear` (no reuse terms, and Akamai blocks non-browser clients), `cost_model:
free`, `status: verified`, priority 2 (full bid ads with quantities when open, but only a few a year).

## Fields

Per accordion item (`div.accordion-item`, `id` is the title without spaces, `data-index` its position):

| Field | Source in HTML | Example (2026-03-14 copy) |
| ----- | -------------- | ------------------------- |
| title | `.accordion-heading .title` | 2026 Mill and Overlay |
| city_project_number | first `<p>`, "City project number NNNNN" | 25609 |
| bid_number | `<p>` "Bid number YYYY-NNN-ENG" (not on every item) | 2026-002-ENG |
| bid_deadline | `<p>` after `<h3>Bid Deadline</h3>`, free text | 1 p.m. local time on Thursday, March 12, 2026 |
| location | `<p>` after `<h3>Location</h3>` | Minnetonka City Hall |
| overview | `<p>` after `<h3>Overview</h3>` | text |
| quantities | `table.tableData` after `<h3>Quantities</h3>`: header row Item, Quantity, Unit | Type SP 9.5 Wearing Course Mix, 7200, Ton |
| questcdn_document_number | "bid document No. NNNNNNNN" in the text | 10060831 |
| contact | engineer named in "Direct inquiries to" (mailto obfuscated as HTML entities) | consulting engineer |

No posted date, awardee or bid results. Headings vary between items (the second 2026-03-14 item puts its
overview in an `<h3>`), so the parser must key on text, not position.

## Size and freshness

0 open on 2026-12-06 and 2 in the 2026-03-14 copy (a mill and overlay and a trail); aggregators list a few more
2026 Minnetonka bids (sidewalks, a force main), so roughly 5 to 10 a year. Incremental: fetch the page daily; key by city project number (or the accordion `id` when it has
none); mark items that disappear as removed. Join keys: city project number, QuestCDN document number, agency.
Minnetonka is not among the agencies `connex` lists by count.

## Ingestion

`src/ingest/minnetonka-bids.ts` reads the accordion daily and skips the "Active Bids" placeholder ("None at this
time."). Each bid is keyed by city project number (else `item:<accordion id>`), with the project number in
`agency_number`, the QuestCDN number in `questcdn_id`, the contact as published, and the overview, bid number,
deadline, location and quantities in `description`. A deadline with a year becomes `due_at` (or `due_text` with no
time) and closes the bid once past; one with no year stays only in the description. Unlisted bids are marked
removed; a page with no accordion widget throws. Akamai's 403 to a plain fetch is recorded as the source's
`last_error` until the city allows MNdex.
