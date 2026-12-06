# Scott County Bids

Created: 2026-12-06 · Last updated: 2026-12-06

Scott County runs a CivicPlus website (<https://www.scottcountymn.gov/>) behind a Cloudflare firewall that
blocks MNdex's clients, so its bid pages could not be read. Registry entry: `scott-county-bids`.

## Access attempts (2026-12-06)

- Plain HTTP (`curl`, browser user agent): 403 "Attention Required! | Cloudflare" for `/` and `/robots.txt`.
- `pnpm capture` (headless Chrome) on `/`: 403 plus a Cloudflare challenge POST
  (`/cdn-cgi/challenge-platform/...`); `captures/scott-county-bids/endpoints.json` records both.
- Playwright CLI: the home page loaded once ("Scott County, MN | Official Website"), then `/bids.aspx`,
  `/Search?searchPhrase=bids` and `/148` all returned "Sorry, you have been blocked. You are unable to access
  civicplus.io". MNdex stopped there: it does not evade bot protection (DECISION in `docs/progress.md`).

The home page's links match the other CivicPlus counties (`/site/copyright`, `/site/privacy`,
`/calendar.aspx`, `/CivicAlerts.aspx`), so bids are most likely in the CivicPlus Bids module at `/bids.aspx`,
as for `washington-county-bids`. Not confirmed.

## Terms

Not read: `/robots.txt` and `/site/copyright` sit behind the same firewall. Result: `automation_allowed:
unclear`, `status: needs-human`.

## What third-party listings show

Bid aggregators (for example [Govly](https://app.govly.com/public/opportunities/16595096) and
[ConstructConnect](https://projects.constructconnect.com/details/7488084-2026-scott-county-sealcoats&find_loc=minnesota-55379))
repost Scott County solicitations: sealcoats, trail and pavement projects, building demolitions, radio towers,
waste collection, lawn care and Scott Watershed Management Organization engineering RFPs. Their text says
construction bids are submitted electronically through BidVault (bidders buy bid credits) following the
county's "Electronic Bidding Guide", with documents on a "Public Dashboard". MNdex did not use these
aggregators as a source.

## Owner action

Ask Scott County (or CivicPlus) to allow MNdex's crawler by user agent, or for a bid feed, and for its
reuse terms; see `docs/access-options.md`. Then evaluate `/bids.aspx` like `washington-county-bids`.
