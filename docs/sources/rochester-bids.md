# City of Rochester Bid and Proposal Requests

Created: 2026-12-06 · Last updated: 2026-12-06

The City of Rochester lists its active requests for bids, proposals and qualifications on one page of its
GovStack (Umbraco) website. Registry entry: `rochester-bids`.

- Page <https://www.rochestermn.gov/business-development/bid-proposal-requests/> (the old City Clerk URL
  `/government/departments/city-clerk/official-notifications/requests-for-bids-proposals` redirects here):
  an "Active Requests" accordion, one item per solicitation, with PDF links on the GovStack CDN.
- Electronic bids are submitted through UCCS bidVAULT (<https://bidvault.uccs.com/>), a Nuxt app on the same
  platform as Connex. Its API needs a login (`/api/auth/login`, `/api/table/...`); `/api/auth/terms` and
  `/robots.txt` return "Resource Not Found". Never used beyond the landing page.
- Public Works project files are on OneOffice (`mn-ci-rochester.app.rtvision.com/oneoffice/bidding`), whose
  contracts and awardees (359 Rochester awards) are already in `connex` (`docs/sources/connex.md`). Airport
  project files are on QuestCDN, never fetched (`docs/sources/questcdn.md`).

## Terms

- `www.rochestermn.gov/robots.txt`: `User-agent: *` with `Disallow:` only for `/bin/`, `/config/`,
  `/install/`, `/umbraco/`, `/views/` and `/sandbox/`. The bids page is allowed.
- Footer: "© 2026 City of Rochester". The site has no terms of use; the
  [privacy policy](https://www.rochestermn.gov/privacy-policy/) says "The Minnesota Government Data Practices
  Act governs all data that the City" collects, and nothing about bots or reuse.
- Plain HTTP gets 200; no bot check.

Result: `automation_allowed: unclear` (copyright notice with no reuse grant), `cost_model: free`,
`status: verified`, priority 2: only a handful of non-construction RFPs and RFQs, with no bid numbers or awards.

## Endpoints

| Endpoint                                                          | Use                                   |
| ----------------------------------------------------------------- | ------------------------------------- |
| `GET /business-development/bid-proposal-requests/`                | Active requests, HTML accordion       |
| `GET https://media-002-us.cdn.govstack.com/rochestermn-us/media/<key>/<name>.pdf` | Solicitation and requirement PDFs |
| `GET https://bidvault.uccs.com/`                                  | bidVAULT landing page (login app)     |

No JSON and no paging; the page holds every item.

## Fields

Per accordion item (`.anchored-accordion` → `p.tab a` then `div.repeatable-content .text`):

- `title`: the tab text, `"<type>: <name>"` (`Request for Qualifications: Link Bus Rapid Transit Creative
  Campaign Strategy & Concept Development`); `name` attribute is a slug of it.
- `documents`: each `<a>` in the body, with link text and PDF URL.
- `opened`: prose after `<strong>Opened: </strong>` (`October 2, 2026`).
- `due`: prose after `<strong>Proposals Due:</strong>` (`11:59 p.m. Central Standard Time, October 21, 2026`).

The "Electronic Bid Requests" item is a fixed pointer to bidVAULT, not a solicitation; skip it. The title is
the only key.

## Size and freshness

One active request on 2026-12-06 (an RFQ due 2026-10-21, still listed). Items change a few times a year.
Incremental: fetch daily, diff items by title, set `removed_at` when one drops out.

## Quirks

- Items stay listed after their due date; compare `due` to today.
- Dates are prose with time zone words; parse the trailing date.
- No awardees here; Rochester construction awards come from `connex`.
