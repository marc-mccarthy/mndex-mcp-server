# Endpoint Catalog

Created: 2026-12-06 · Last updated: 2026-12-06

Every endpoint, bulk file or page MNdex calls or has documented, what it costs to reach, where the
knowledge comes from, and which MCP tool reads its data. Discovery (`docs/discovery-prompt.md`) adds a
section per source as it evaluates it; `sources/registry.yaml` holds the source-level facts and
`docs/sources/<id>.md` the field lists.

`pnpm tracker` turns this file into `docs/endpoint-tracker.html` (gitignored): one row per method and URL,
with each step from discovery to live, read from the repo or ticked in `docs/endpoint-status.json`. Every
method is colored the same way.

In the Tool column, name each MCP tool in backticks (`mndex_...`); `not built` means no tool reads the
row's data yet. The tracker flags a named tool that no file under `src/` registers.

## Legend

**Method**: the HTTP method, any of `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`; several are
comma-separated. Every endpoint found is recorded, whatever its method.

**Path**: the full URL in backticks; several are comma-separated. The query string may be shown, but a
row is keyed by method, origin and path only.

**Class**:

- `open`: no account, key or fee.
- `key`: a free API key or token is needed (`needs-human` until the owner gets one).
- `login`: only behind an account (`needs-human`; never automated by discovery).
- `paid`: a fee or license agreement is needed (`needs-human`; never ordered by discovery).
- `unclear`: reachable with no login, but robots.txt disallows it or the terms limit reuse or are unclear.
  Captured; the terms are quoted in `docs/sources/<id>.md` so the owner can decide on republishing.
- `blocked-terms`: the terms explicitly forbid automated access. Never fetched; the row records the
  endpoint, and `docs/access-options.md` the legal route (bulk agreement, subscription, data request).

**Evidence**: `docs` (the source's official API or file documentation), `sample` (a sample saved under
`samples/<source_id>/`), `capture` (recorded by `pnpm capture` in `captures/<source_id>/endpoints.json`).

## Sources

Each section is headed by the source id from `sources/registry.yaml`:

```markdown
### <source_id>

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
```

### open-parcels

| Method    | Path                                                                                                                         | Class  | Evidence              | Tool      |
| --------- | ---------------------------------------------------------------------------------------------------------------------------- | ------ | --------------------- | --------- |
| GET, POST | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mngeo/plan_parcels_open/FeatureServer`                   | `open` | docs, capture         | not built |
| GET, POST | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mngeo/plan_parcels_open/FeatureServer/0`                 | `open` | docs, capture         | not built |
| GET, POST | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mngeo/plan_parcels_open/FeatureServer/0/query`           | `open` | docs, sample, capture | not built |
| POST      | `https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mngeo/plan_parcels_open/FeatureServer/layers`            | `open` | capture               | not built |
| GET       | `https://operations.gis.data.mn.gov/api/publicdownload/download/511/plan_parcels_open.gpkg`                                  | `open` | docs                  | not built |
| GET       | `https://operations.gis.data.mn.gov/api/publicdownload/download/511/plan_parcels_open.zip`                                   | `open` | docs                  | not built |
| GET       | `https://operations.gis.data.mn.gov/api/publicdownload/download/511/metadata.pdf`                                            | `open` | docs                  | not built |
| GET       | `https://www.arcgis.com/sharing/rest/content/items/69148d3959194a05a23964cc60f6517b`                                         | `open` | docs, capture         | not built |
| GET       | `https://www.arcgis.com/sharing/rest/content/items/69148d3959194a05a23964cc60f6517b/data`                                    | `open` | capture               | not built |
| GET       | `https://www.arcgis.com/sharing/rest/content/items/69148d3959194a05a23964cc60f6517b/info/metadata/metadata.xml`              | `open` | docs, capture         | not built |
| POST      | `https://www.arcgis.com/sharing/rest/content/items/69148d3959194a05a23964cc60f6517b/groups`                                  | `open` | capture               | not built |
| GET       | `https://opendata.arcgis.com/api/v3/datasets`                                                                                | `open` | capture               | not built |
| GET       | `https://gis.data.mn.gov/datasets/open-parcels-in-minnesota`                                                                 | `open` | capture               | not built |
