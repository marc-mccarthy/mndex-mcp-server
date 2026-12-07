# Roseville Permits (Accela Citizen Access)

Created: 2026-12-06 · Last updated: 2026-12-07

The City of Roseville runs its permits in Accela Citizen Access: `https://www.cityofroseville.com/ePermits`
redirects to <https://aca-prod.accela.com/roseville_mn/>. Its Building Records search needs no login and lists
every building, electrical, mechanical and plumbing permit (the city does its own electrical inspections) with
type, status, date, address and description. Each record's detail page, which plain HTTP reads, adds the
applicant, the licensed professional with a DLI license number, the owner, job value and the Ramsey parcel. Same
Accela product as [maplewood-permits](maplewood-permits.md). Registry entry: `roseville-permits`. Bids:
`roseville-bids` was skipped (four free-text RFQ pages; engineering bids are on ConneX MN, see
[connex](connex.md)).

## Terms

- `aca-prod.accela.com/robots.txt`: 404 (no rules).
- `www.cityofroseville.com/robots.txt`: `Crawl-delay: 10` for all agents; its AI-crawler group (including
  ClaudeBot) disallows `/bids.aspx` and other CivicPlus modules. The `/ePermits` redirect is not disallowed.
- City [copyright notice](https://www.cityofroseville.com/site/copyright): "All content © 2006-2026 Roseville
  and its representatives. All rights reserved." No reuse or bot clause. Accela pages show no terms.

Result: `automation_allowed: unclear`, `cost_model: free`. Better route: a permit export or written OK to
republish from the city; row in `docs/access-options.md`.

## Endpoints

Base: `https://aca-prod.accela.com/ROSEVILLE_MN`.

| Endpoint | Use |
| -------- | --- |
| `GET {base}/Default.aspx` | Home; modules Building, Enforcement, Fire, Planning, Licenses |
| `GET {base}/Cap/CapHome.aspx?module=Building&TabName=Building` | Search form (ASP.NET WebForms) |
| `POST {base}/Cap/CapHome.aspx?module=Building&TabName=Building` | Postback: search, page, sort, CSV export |
| `GET {base}/Cap/CapDetail.aspx?Module=Building&TabName=Building&capID1=<>&capID2=<>&capID3=<>&agencyCode=ROSEVILLE_MN` | One record's detail page |

The search is the same WebForms postback as Maplewood's: permit number, permit type, project name, start and
end date (default the last two years), license type and number, first and last name, business name, street
number range and name, parcel ID, city, state and ZIP. The grid shows 10 a page and labels counts above 100 as
"100+". Typing a date into the masked field with Playwright's `fill` gave "String was not recognized as a valid
DateTime"; a plain HTTP postback with every form field, the dates as `MM/DD/YYYY`, and Referer and Origin
headers works (2026-12-07: 2026-11-30 to 2026-12-07 returned "Showing 1-10 of 100+", and the `Next >` postback
"Showing 11-20"). The `Download results` export postback did not return a file in Playwright, as with Maplewood.

## Fields

Grid row (`samples/roseville-permits/search-results-page1.txt`; the real markup in `search-results-grid.html`,
the same span ids as Maplewood plus `lblExpirationDate`, with `lblProjectName` empty): Permit Number (`B26-3157`, `E26-1231`,
`M26-0816`, `P26-0575`; drafts `26TMP-009939`), Permit Type (`Residential Siding`, `Residential Electrical`,
`Commercial Alteration`), Status (`Submitted`, `Ready to Issue`, `Issued`, `Finaled`, `Expired`, `Closed`),
Date (opened, MM/DD/YYYY), Address, Description (free text, sometimes long), Expiration Date, detail link with
`capID1`-`capID3`.

Detail page (`samples/roseville-permits/capdetail-B26-3157.html`, `capdetail-E26-1231.html`): Permit Status,
Work Location, Applicant (person, business, phone, email), Licensed Professional (business, mailing address,
license type and number: `Contractor BC781275`, `Electrical EA757365`), Project Description, Owner (name and
city line), `Work Valuation ($):` (`$31,543.00`, building permits) and Parcel Information (12-digit Ramsey PIN, block, lot,
subdivision; electrical permits showed "No parcel information").

## Size and freshness (2026-12-06)

- Records opened 2026-12-05 and 2026-12-06 were listed on 2026-12-06.
- 2026 numbers reach B26-3159, E26-1231, M26-0816 and P26-0575: about 5,800 records so far this year (about
  6,300 a year). `Closed` marks permits imported from the city's earlier system. History depth is not measured:
  on 2026-12-07 a 1995 to 2005 search got Accela's 502 and 503 pages.

## Incremental fetch

`src/ingest/accela-permits.ts`, with `src/ingest/roseville-permits.ts` as the site config, works as for
[maplewood-permits](maplewood-permits.md): one week of opened dates at a time, each week's grid paged, a
record's detail page fetched only when its grid row (now with the expiration date) is new or changed. Daily the
last 30 days; every 30 days the last year; the first load starts at 1995-01-01, at most 400 detail pages a run.

## Join keys

- Parcel: the 12-digit Ramsey PIN; `state_pin = '27123-' || PIN`. The one checked (052923220061) matched
  `metrogis-parcels` at 2474 Brenner; the permit's Owner (`J W MOORE INC`) differs from the county's owner, so
  keep the permit's owner as published and take ownership from parcels.
- Contractor: Licensed Professional license number is a DLI `Lic_Number` (`BC` building contractor, `EA`
  electrical) for an exact join to `dli-licenses`.
- Address: the grid shows only the street, direction last (`534 Lovell Ave W Unit 7`); `address_norm` adds the
  city and drops the unit (`534 LOVELL AVE W|ROSEVILLE`), as parcels keep units apart.
- People: applicant (business name, else the person), owner and licensed professional names go to
  `people_index` in their published roles.

## Quirks

- Applicant and licensed professional blocks show emails and phone numbers; they are not stored. The licensed
  professional block starts with the email line.
- The grid's Expiration Date showed the opened date for records not yet issued and about 180 days on for most
  issued ones (2026-12-07); it is stored as `expires_on` as published.
- Owner names, the work location and the parcel number carry a trailing `*` (primary marker); strip it.
- Descriptions are free text typed by applicants and can be long or personal; store as published.
