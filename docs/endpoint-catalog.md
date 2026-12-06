# Endpoint Catalog

Created: 2026-12-06 · Last updated: 2026-12-06

Every endpoint, bulk file or page MNdex calls or has documented, what it costs to reach, where the
knowledge comes from, and which MCP tool reads its data. Discovery (`docs/discovery-prompt.md`) adds a
section per source as it evaluates it; `sources/registry.yaml` holds the source-level facts and
`docs/sources/<id>.md` the field lists.

In the Tool column, `not built` means no tool reads the row's data yet.

## Legend

**Method**: the HTTP method the source expects. Every call MNdex makes only reads public data; a POST
row is a read sent as POST (for example an ArcGIS `query` with a long `where`). Hard rule 4 of the
discovery prompt forbids any request that creates, changes or sends something, so no such row exists.

**Class**:

- `open`: no account, key or fee.
- `key`: a free API key or token is needed (`needs-human` until the owner gets one).
- `login`: only behind an account (`needs-human`; never automated by discovery).
- `paid`: a fee or license agreement is needed (`needs-human`; never ordered by discovery).
- `blocked-terms`: the terms or robots.txt forbid automated access; never called.

**Evidence**: `docs` (the source's official API or file documentation), `sample` (a sample saved under
`samples/<source_id>/`), `har` (seen in a browser network capture of the public search page).

## Sources

No source evaluated yet. Each section is headed by the source id from `sources/registry.yaml`:

```markdown
### <source_id>

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
```
