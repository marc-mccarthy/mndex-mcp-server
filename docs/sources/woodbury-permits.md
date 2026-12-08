# Woodbury Building Permits

Created: 2026-12-06 · Last updated: 2026-12-06

The City of Woodbury's permit pages sit on its CivicPlus website (<https://www.woodburymn.gov/>) behind a
Cloudflare firewall that now blocks MNdex's clients, so the permit page, its portal link and the terms could
not be read. Registry entry: `woodbury-permits`. The city's bids are `woodbury-bids` (skipped).

## Access attempts (2026-12-06)

- Plain HTTP (`curl`, browser user agent) on `/robots.txt`: 403 "Sorry, you have been blocked. You are unable
  to access civicplus.io".
- Playwright CLI: the home page loaded once and shows a "Building Permits" quick link to
  `/1346/Building-Permits-Inspections`. Opening that link (by URL and by clicking) returned 403 "Attention
  Required! | Cloudflare", and the reloaded home page's menu calls failed with 403.
- WebFetch: 403 on `/1346/Building-Permits-Inspections`, `/disclaimer` and `/copyright`.

An earlier session (`woodbury-bids`) could still read the site with Playwright; this one could not. MNdex
stopped there: it does not evade bot protection.

Third-party permit guides (not used as a source) say Woodbury takes permits through a Tyler EnerGov portal;
its URL was not found, and `woodburymn-energovweb.tylerhost.net` does not resolve. Woodbury is not a LOGIS
ePermits city (`logis-epermits`).

## Terms

Not read: `/robots.txt`, `/disclaimer` and `/copyright` are behind the same firewall. Result:
`automation_allowed: unclear`, `status: needs-human`.

## Owner action

Ask the City of Woodbury (Building Inspections, 651-714-3543) or CivicPlus to allow MNdex's crawler by user
agent, or for a permit export or monthly permit report, and for its reuse terms; see `docs/access-options.md`.
Then find the permit portal from `/1346/Building-Permits-Inspections` and evaluate it.
