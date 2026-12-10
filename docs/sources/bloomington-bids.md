# City of Bloomington Bids and Requests for Proposals

Created: 2026-12-06 · Last updated: 2026-12-10

The City of Bloomington posts its open bids, requests for proposals, quotes and qualifications on a Drupal 8
page, with a short "Recently Closed" list below. Registry entry: `bloomington-bids`.

- List page <https://www.bloomingtonmn.gov/pur/bids-and-requests-proposals-advertisement> (the older
  `/pur/bids-and-requests-proposals` and `/node/58` redirect or alias here).
- Detail pages `/fin/bids/<slug>` and `/pur/bids/<slug>`: title, body and project number.
- Documents, questions and submissions are on bids&tenders (`bloomingtonmn.bidsandtenders.net`), whose terms
  ban commercial screen scraping; never fetched beyond robots.txt (registry entry `bids-and-tenders`).
- Engineering construction bids are on RTVision OneOffice and Connex; Bloomington's 70 awarded contracts are in
  `connex` (`docs/sources/connex.md`).

## Terms

- `www.bloomingtonmn.gov/robots.txt`: the Drupal default (`Disallow:` for `/core/`, `/admin/`, `/search/`,
  `/user/...` and similar). The bid pages are allowed.
- Footer: "©2026 City of Bloomington MN. All Rights Reserved." No sitewide terms of use was found; the
  plats page has its own data disclaimer that does not cover bids.
- Plain HTTP gets 200; the page has an `antibot` form module for its forms only.

Result: `automation_allowed: unclear` (all rights reserved, no reuse grant), `cost_model: free`,
`status: verified`, priority 1 (structured open bids with project number and deadline for the fourth-largest
city).

bids&tenders [Terms of Service](https://bidsandtenders.com/terms-of-service/), clause 13: "Use of any automated
system or software ... to extract any data from this website for commercial purposes ("screen scraping") is
strictly prohibited." Clause 11: users "may not use, reproduce, distribute, publish, link, relink, or
communicate any information obtained ... for any commercial reason, unless such activity has been expressly
approved". So `bids-and-tenders` is `automation_allowed: no`, `status: needs-human`.

## Endpoints

| Endpoint                                              | Use                                        |
| ----------------------------------------------------- | ------------------------------------------ |
| `GET /pur/bids-and-requests-proposals-advertisement`  | Open and Recently Closed lists, HTML       |
| `GET /fin/bids/<slug>`, `GET /pur/bids/<slug>`        | One solicitation: title, body, project number |

No JSON and no paging seen; all open rows are on the page.

## Fields

Open rows (`.view.bids.open-bids .views-row`):

- `title`: `h2 a` text, usually `"<project number> <name>"` (`26-66 Safety Consultant RFP`); `href` is the
  detail path, the key when there is no project number.
- `body`: description HTML, with a "HERE" link to `bloomingtonmn.bidsandtenders.net/Module/Tenders/en/Tender/
  Detail/<uuid>` or to an outside site (the mural RFQ links to CaFÉ).
- `deadline`: `.views-field-field-deadline time[datetime]` (`2026-12-22T11:00:00Z`) and its text
  (`December 22, 2026 - 11:00 a.m.`). The `Z` is wrong: the value is local Central time.
- `project_number`: `.views-field-field-project-number .field-content` (`26-66`); missing on some rows.

Recently Closed rows (`.view.bids.recently-closed .views-row`): `h3 a` title and detail path only.

## Size and freshness

5 open and 3 recently closed on 2026-12-06. Project numbers run to 26-66, so about 60 solicitations a year.
Incremental: fetch the list daily, diff by project number or detail path; a row moving to Recently Closed is
closed, one gone from both lists gets `removed_at`.

## Quirks

- Some rows have no project number (the mural RFQ, the hearing officer RFQ at `/node/19948`).
- Titles mix case (`26-56 IT TICKETING SYSTEM`).
- No awards on the city site; construction awardees come from `connex`.

## Ingestion

`src/ingest/bloomington-bids.ts` reads the list page daily into opportunities; the list carries the body. When a
title names no type (RFP, RFQ, bid), the row keeps the type already stored; an open bid with none stored reads its
own page on each run until a type is stored, where `<div class="field field-request-type ...">` gives it ("Request for Proposals" in
`samples/bloomington-bids/26-56-it-ticketing-system.html`, after a wrapper div that only names the field). A page
that fails is logged and leaves `other`, to be read again next run. Record id: the project number, else the `NN-NN` prefix of the title, else
the detail path. The prefix is cut from the stored title. Open rows are `open` until their deadline passes, then
`closed`; Recently Closed rows are `closed` and keep the description, deadline and documents stored from their
open row. A deadline that is not a date goes to `due_text`. Body links are the documents. Rows gone from both
lists get `removed_at`; a page with no rows is refused.
