# Eagan Permits

Created: 2026-12-06 · Last updated: 2026-12-06

The City of Eagan runs permits in LAMA at <https://eagan.onlama.com/> ("City of Eagan | Permitting"),
linked from the city's [Building Inspections](https://cityofeagan.com/buildinginspections) page as "Online
Permit Search". Registry entry: `eagan-permits`. The city's bids are `eagan-bids`.

## What the portal offers

The home page (read in a Playwright browser on 2026-12-06) says: "This site allows you to search permit data
on-line. You may also create an account to submit permit applications, track the progress, and make
payments." Its links: Advanced Search (`/AdvancedSearch.aspx`), Open Data (`/Dashboard.aspx`, "View and
download from the available reports"), Fee Finder, Apply, Contractor Status, Inspections, Rental
Inspections.

Other cities on the same software publish monthly and weekly permit lists, issued-permit lists and
valuation summaries on their Open Data page (for example SeaTac, WA and Fargo, ND), so Eagan's Open Data is
the likely route to a permit list. Not confirmed.

## Access attempts (2026-12-06)

- `robots.txt` (plain HTTP): readable, see Terms.
- Home page: loaded in Playwright.
- `/Dashboard.aspx`: Playwright got 403 "Just a moment... Performing security verification" (a Cloudflare
  challenge) that did not clear after 8 seconds; plain HTTP got 403.
- `/AdvancedSearch.aspx`: plain HTTP got 403.

MNdex stopped there: it does not evade bot protection.

## Terms

No terms of use found. `eagan.onlama.com/robots.txt` is Cloudflare's managed file: for `User-agent: *`
"Content-Signal: search=yes,ai-train=no,use=reference" and "Allow: /", plus `Disallow: /` for named AI
crawlers, including ClaudeBot. Result: `automation_allowed: unclear`, `status: needs-human`.

## Owner action

Ask the City of Eagan (commdevelopment@cityofeagan.com) to allow MNdex's crawler by user agent on
`eagan.onlama.com`, or for a recurring issued-permits report, and for reuse terms; see
`docs/access-options.md`. Then evaluate `/Dashboard.aspx` and `/AdvancedSearch.aspx`.
