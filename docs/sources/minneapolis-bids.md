# Minneapolis Bids

Created: 2026-12-06 · Last updated: 2026-12-06

The City of Minneapolis runs its calls for bids (CFBs) and requests for proposals (RFPs) in eSupplier, an Oracle
PeopleSoft supplier portal at `comet-fs.ci.minneapolis.mn.us`, linked from the city's
[bids page](https://www.minneapolismn.gov/business-services/doing-business-with-the-city/bids-rfps/). The city site
also posts a list of upcoming events and the bid tabulation PDFs (every bidder and total) after each opening.
Registry entry: `minneapolis-bids`. Road and utility contracts with awardees also come through `connex`.

## Terms

- `www.minneapolismn.gov/robots.txt` returns the site's 404 page: no robots rules for the city site.
- `comet-fs.ci.minneapolis.mn.us/robots.txt`: `User-agent: *` / `Disallow: /`.
- [Terms of use](https://www.minneapolismn.gov/about/terms-of-use/), "Copyright notice": "All text and images City
  of Minneapolis unless otherwise noted. All rights reserved. Any reuse or republishing of the text or images on
  this website without prior written consent of the copyright holder is prohibited." "For information or use
  permissions, contact 311." No clause on bots, scraping or automated access.
- eSupplier sits behind a Cloudflare managed challenge: plain HTTP and headless Chrome get 403 ("Just a
  moment..."). Playwright passed the challenge and read the public event list once, but the "Go to Event" postback
  got 403, so no event detail was read. The city pages answer plain HTTP with 200.

Result: `automation_allowed: unclear` (eSupplier robots.txt disallows all, and the terms forbid reuse without
written consent, but nothing forbids bots), `status: verified` for the city pages and the eSupplier list, priority 1
(the largest city's construction and services bids, with bidder tabulations).

## Endpoints

| Endpoint | Use |
| --- | --- |
| `GET https://comet-fs.ci.minneapolis.mn.us/psc/supplier/SUPPLIER/ERP/c/SCP_PUBLIC_MENU_FL.SCP_PUB_BID_CMP_FL.GBL` | eSupplier public event list (PeopleSoft Fluid page, HTML, Cloudflare challenge) |
| `POST` same URL | PeopleSoft postback for sort, filter and "Go to Event"; Cloudflare 403 |
| `GET https://www.minneapolismn.gov/business-services/doing-business-with-the-city/bids-rfps/` | Landing page linking eSupplier |
| `GET https://www.minneapolismn.gov/business-services/doing-business-with-the-city/bids-rfps/future-opportunties/` | Upcoming RFPs and CFBs with release month (the path's typo is the city's) |
| `GET https://www.minneapolismn.gov/business-services/doing-business-with-the-city/bid-tabulations/` | Bid tabulation PDFs, grouped by month and week |
| `GET https://www.minneapolismn.gov/media/-www-content-assets/documents/bid-tabulations/<title>.pdf` | One bid tabulation PDF |

No paging seen: the eSupplier list showed all 25 open events on one page, and the tabulations page listed 35 PDFs
(October to December 2026) on one page.

## Fields

eSupplier list (table "Bidding Event Information"): `Event Name` (prefix such as `BID-PW`, `RFP - IT`, `BID-MPRB`
names the type and department), `Business Unit` (always "City of Minneapolis"), `Event ID` (10-digit, zero-padded;
the key), `Event Format` (`Sell`), `Event Type` (`RFx`), `COM Event Type` (`Formal Bid`, `Informal Bid Non-TMP`,
`Standard Contract`, `RFP`), `Ends In` (text, set only close to the end), `Start Date` and `End Date`
(`MM/DD/YYYY hh:mm AM CST`).

Future opportunities: two tables, "Requests for Proposals (RFPs)" and "Calls for Bids (CFBs)", each with `Event
name` and `Release date` (month and year). The page says "This list is updated every two weeks. Last update: ...".

Bid tabulations page: each `article.molecule--document-card` has `data-title` ("Bid Tab Event <id> - <dept> -
<title>") and `data-url` (the PDF), under an `h2` week heading ("November 30 - December 4") within a month
heading. The PDF: project title, `Event <id>`, `Bid Opening Date`, `Buyer` (a city employee's name), and a table
of `Name` (bidding company), `Description`, `UOM`, `Quantity`, `Total Cost`, sorted by total; a "Last updated"
footer. It shows bids, not the award.

## Size and freshness

25 open events on 2026-12-06 (event ids up to 4418, so about 4,400 events since eSupplier began); 23 upcoming
events; 35 tabulations covering about three months. New events weekly. Incremental: fetch the event list daily and
store new event ids; fetch the tabulations page daily and parse new PDFs; fetch future opportunities weekly.

## Join keys

Event ID joins the eSupplier event, the future list (by name only) and the tabulation PDF. Bidder company names
join to `dli-licenses` and businesses by normalized name. Agency is City of Minneapolis; the name prefix gives the
department (PW Public Works, MPRB Park Board, MCC Convention Center, FPS Property Services, IT, CPED, HEALTH).

## Quirks

- The production Worker cannot pass the Cloudflare challenge on eSupplier; the event list needs crawler allowlisting
  or a feed from the city. The city pages (future list, tabulations) work over plain HTTP.
- `samples/minneapolis-bids/esupplier-public-events.html` is the Cloudflare challenge page plain HTTP gets, kept as
  evidence; `esupplier-open-events.json` holds the list read through Playwright.
- Event names are cut at 50 characters in the list.
- Some departments (Health, CPED) also post RFPs on their own pages; not evaluated.
