# City of Duluth Bids and Requests for Proposals

Created: 2026-12-06 · Last updated: 2026-12-06

The City of Duluth Purchasing Office lists every current and past bid and RFP since 2019 on one page of its
Umbraco website, each with its PDFs, including a bid summary that names every bidder and price. Registry
entry: `duluth-bids`.

- Page <https://duluthmn.gov/purchasing/bids-request-for-proposals/>: two accordion panels, "Current Bids &
  Projects" (`#rfp-current-bids`) and "Archived Bids & Projects" (`#rfp-archived-bids`, one folder per year,
  2019 to 2026).
- Full bid packages and plans for construction and commodity bids are on Bid Express
  (<https://www.bidexpress.com/>): "You must register for a free account to browse the site and search for
  advertisements." Never used (HARD RULE 3).
- The page also holds a planholder sign-up form (`#rfpVendorForm`); never submitted (HARD RULE 4).
- Road and utility contracts with awardees (134 Duluth awards) are in `connex` (`docs/sources/connex.md`).

## Terms

- No `robots.txt` (404 on `duluthmn.gov`).
- Footer: "© City of Duluth, Minnesota. All Rights Reserved | Disclaimers".
- [Disclaimers](https://duluthmn.gov/disclaimers/), "Copyright": "While the City of Duluth provides the
  information on this server to anyone, we retain copyright on all text, graphic images, and other content.
  This means that you may not: distribute the text or graphics to others without the express written
  permission of the City of Duluth; "mirror" this information on your server without our permission; or modify
  or re-use the text or graphics on this system. You may print copies of the information for your own personal
  use and; reference this server from your own documents. Commercial use of the materials is prohibited without
  the written permission of the City of Duluth."
- No clause on bots or automated access. Plain HTTP gets 200; no bot check.

Result: `automation_allowed: unclear` (no bot ban, so captured and sampled), `cost_model: non-commercial-only`
(commercial use needs written permission, and MNdex is sold), `status: needs-human`, priority 1: the richest
city bid archive so far, with every bidder and price. See the `DECISION` in `docs/progress.md`.

## Endpoints

| Endpoint                                      | Use                                                        |
| --------------------------------------------- | ---------------------------------------------------------- |
| `GET /purchasing/bids-request-for-proposals/` | Current and archived solicitations with PDF links, HTML    |
| `GET /media/<key>/<name>.pdf` (or `.docx`)    | Invitation to bid, RFP, addenda, planholder list, bid summary |
| `GET /disclaimers/`                           | Terms                                                      |

No JSON and no paging; the one page (about 800 KB) holds everything.

## Fields

Each solicitation is an `<li>` with a `<button class="project">` whose text is `"<number> <title> (due M/D)"`
(`26-99779 Westside Market Building Demolition (due 12/15)`), followed by a `<ul>` of `<a href="/media/...">`
documents with a title-cased link text (`26 AA03 Bid Summary`). Year folders are also `button.project` items
named `"<YYYY> RFPs and Bids (Archived)"`.

- `number`: `YY-99nnn` (invitations to bid), `YY-AAnn` (RFPs and annual bids), `YY-0nnn` (others). The key.
- `title`, `due` (month and day only; the year comes from the number or the folder).
- `documents`: link text and URL. A document whose name has `bid-summary`, `tabulation` or `bid-tab` is the
  bid result; `planholders-list.docx` lists plan holders.

Bid summary PDFs are spreadsheet prints: header "City of Duluth / <number> / <title> / Bids Opened on <date>",
one column group per bidder (company name) and one row per item, with unit and total prices. Layout differs per
bid, so parse the header and bidder names, and keep the PDF link for the rest.

## Size and freshness

On 2026-12-06: 3 current solicitations, about 607 in all since 2019 (618 `button.project` items less 8 year
folders and the 3 current), 317 bid summary or tabulation PDFs, 2,078 documents. New items a few times a week.
Incremental: fetch the page daily, diff by number, fetch new bid summaries.

## Quirks

- The due date has no year; "Due" and "due" both appear.
- Addenda sometimes sit under the wrong solicitation (an `addendum-no-3-to-26-0599.pdf` under 26-99779).
- Planholder lists are `.docx`.
- Bidder names are companies, stored as published; they join to `dli-licenses` and Part 2 businesses by name.
