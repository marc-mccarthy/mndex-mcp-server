# Minneapolis Public Schools Bids

Created: 2026-12-06 · Last updated: 2026-12-06

Open bids and proposals from Minneapolis Public Schools (SSD 1) on its Procurement page:
<https://www.mpschools.org/departments/finance/procurement> (`procurement.mpls.k12.mn.us` redirects
there). Construction projects are numbered `OP<fiscal year>-<seq>`, for example `OP27-2708` (FY 2027
roofing), and requests for proposals `RFP <fiscal year>-<seq>`, for example `RFP 27-02`. Registry entry:
`mpls-schools-bids`.

## Terms

- No site terms of use or reuse clause found on the Procurement page.
- robots.txt (`User-agent: *`, both hosts): `Crawl-delay: 5`, disallows `/page.cfm`, `/fs/` (with
  exceptions, including `Allow: /fs/resource-manager/view/`, where the bid documents live), `const_page`
  queries and `/departments/finance/procurement/post-details`. The Procurement page and its
  `~board/open-bids-and-proposals/post/` URLs are not disallowed.
- Cloudflare: both hosts return a 403 "Just a moment..." managed challenge to plain HTTP and to
  `pnpm capture`'s headless Chrome. Playwright loaded the Procurement page once, then was challenged on a
  bid post.

Result: `automation_allowed: unclear`, `cost_model: free`, `status: needs-human` (a Worker's fetch gets
the 403, as for `anoka-hennepin-schools-bids` and `metro-council-bids`).

## Endpoints

| Endpoint | Use |
| -------- | --- |
| `GET https://procurement.mpls.k12.mn.us/` | Redirects to the Procurement page (behind the challenge) |
| `GET https://www.mpschools.org/departments/finance/procurement` | Finalsite page with the Open Bids and Proposals list (filters All, RFP) |
| `GET https://www.mpschools.org/departments/finance/procurement/~board/open-bids-and-proposals/post/<slug>` | One bid post (not read: Cloudflare challenge) |
| `GET https://www.mpschools.org/fs/resource-manager/view/<uuid>` | A bid document: the OP or RFP, addenda, questions and answers (not fetched) |

## Size and freshness (2026-12-06)

- 5 open: 4 FY 2027 roofing replacements (Armatage, Webster, Camden High, Bethune Arts) and RFP 27-02
  (cloud ERP, with 4 addenda).
- No awards or tabulations on the page. The School Board approves contracts at its meetings;
  ConstructConnect lists MPS roofing projects (FY26 Anthony Middle, Webster) without awardees.

## Fields

Each list item gives the title (number and name), the post URL, its document links (label and URL) and
category tags (`RFP`). Due dates and bid security are in the post and the OP document. Number, fiscal year
and type come from the title.

## Join keys

Bid number with agency `SSD 1`; the school name in construction titles. No address, parcel or contractor.

## Quirks

- A slug may drop words from the title: `OP27-2707 ... Roofing Replacement Project` has slug
  `op27-2707-fy27-webster-school-roofing-replacement`.
- Whether closed solicitations leave the list is unknown; only FY 2027 items were listed.
