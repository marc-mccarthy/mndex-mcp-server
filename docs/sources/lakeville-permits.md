# Lakeville Building Permits

Created: 2026-12-06 · Last updated: 2026-12-06

The City of Lakeville takes and tracks permits in BS&A Online (uid 3059, linked from the city's "Apply
for/Pay for Building Permits" quick link), whose terms forbid bots and commercial use; see `bsa-online`. The
city's own site posts only monthly totals. Registry entry: `lakeville-permits` (skipped). The city's bids are
`lakeville-bids`.

## Month and Year to Date Permit Reports

The CivicPlus Archive Center list
[Month and Year to Date Permit Reports](https://www.lakevillemn.gov/Archive.aspx?AMID=73) has 15 PDFs on
2026-12-06, from September 2025 to November 2026 (August 2026 and earlier 2025 months partly missing). Each
`Archive.aspx?ADID=<n>` returns one PDF (November 2026 is `ADID=2067`, 250 KB, 9 pages):

- Pages 1 to 6: "Permits Issued - Type & Categories", month beside year to date, with units, construction
  value, amount billed and count per permit type and sub type, and grand totals (November 2026: 711 permits,
  $19,678,134.61 value; 2026 year to date: 8,190 permits, $414,039,176.29).
- Pages 7 and 8: fees by kind (permit, plan check, water and sewer units, Met SAC, state surcharge, water
  meters, PRVs, BS&A tech fee), this year beside last year.

No permit numbers, addresses, contractors or owners, so the reports cannot feed the permits table. They could
back a later city-level permit statistics tool.

## Terms

- Site footer: "All content © 2006-2026 Lakeville, MN and its representatives. All rights reserved." The
  `/site/copyright` page has no reuse, bot or scraping clause.
- `robots.txt`: `User-agent: *` disallows admin, search, map, RSS and calendar paths with `Crawl-delay: 10`;
  `/Archive.aspx` is allowed. A second group disallows the same paths plus `/bids.aspx` and `/CivicAlerts.aspx`
  for AI crawlers, including ClaudeBot.

Result: `automation_allowed: unclear`, `cost_model: free`, `status: skipped` (no per-permit records).

## Owner action

For per-permit records, ask the city's Building Inspections division for a monthly permit export, or BS&A
for consent; see `docs/access-options.md` (`bsa-online`).
