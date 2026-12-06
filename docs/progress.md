# Progress

Created: 2026-12-06 · Last updated: 2026-12-06

Append-only log of discovery work (`docs/discovery-prompt.md`): timestamp, part, what was done, what's next.

- 2026-12-06, Part 0: reset the repo copied from the Legal App MCP Server to a MNdex skeleton (Cloudflare
  Worker, D1 binding `DB`, `mndex_status`, vitest tests, Wrangler config builder). Next: Part 1, starting with Open
  Parcels in Minnesota.

PART 0 COMPLETE

- 2026-12-06, Part 1 discovery: `open-parcels` verified. ArcGIS FeatureServer, 2,714,537 parcels in 60 counties
  (all 7 metro), quarterly, terms allow any use (MnGeo disclaimer). Stored (owner names feed people_index).
  Captured the Hub page, saved samples and a synthetic fixture, started `sources/registry.yaml` and
  `docs/coverage.md`. Next: MetroGIS Regional Parcel Dataset.
- DECISION: discovery caches raw fetches under `.cache/<source_id>/` (gitignored); only small samples go to
  `samples/`.
