# DemandStar

Created: 2026-12-06 · Last updated: 2026-12-06

DemandStar (DemandStar Corporation, now branded Euna OpenBid) hosts bids for many public agencies.
Ramsey County publishes "the majority of our contracting opportunities" there
([how to contract with Ramsey County](https://www.ramseycountymn.gov/businesses/doing-business-ramsey-county/contracts-vendors/how-contract-ramsey-county)).
Ramsey County's agency page:
<https://www.demandstar.com/app/agencies/minnesota/ramsey-county/procurement-opportunities/98cdb2f5-ed67-485d-8b2e-291e644403e5/>.
Registry entry: `demandstar`.

## Terms

[Terms of Use](https://network.demandstar.com/terms-of-use/), "Updated April 12, 2021":

- Section 4(I): you may not "use any robot, spider, data scraping, crawler or other extraction tool (automatic
  or manual) or similar device to monitor or copy DemandStar's web pages or Content contained herein".
- Section 2: no use "for benchmarking purposes, for competitive analysis, or for purposes of commercial data
  aggregation."
- Section 4(D): you may not "sell, license, rent, distribute, reproduce, transmit, publicly display, publish,
  adapt or create derivative works from any Content provided as part of the Services except as expressly
  permitted herein".
- `www.demandstar.com/robots.txt`: `User-agent: *` with no rules.

Result: the terms forbid scraping, so `automation_allowed: no`, `status: needs-human` (HARD RULE 2). Only
robots.txt and the terms page were fetched; no listing page. The app is a JavaScript shell, so the
endpoints are unknown.

## Where the data can come from

- Each agency's own site: Ramsey County lists some "Open opportunities" on its own pages (separate source).
- A data license from DemandStar / Euna (`docs/access-options.md`).
- Official newspaper bid notices, which Minnesota law requires for many public bids.
