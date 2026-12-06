# MNdex

Created: 2026-12-06 · Last updated: 2026-12-06

Minnesota public records MCP server. A Cloudflare Worker serves MCP over Streamable HTTP at `/mcp`
and reads a D1 database of ingested public records. `AGENTS.md` is a symlink to this file.

## Stack

- TypeScript on Cloudflare Workers; `@modelcontextprotocol/server` (`createMcpHandler`, `McpServer`).
- D1 bound as `DB`. No schema yet; `docs/schema/normalized.md` will define it.
- pnpm, Node 26 (`.node-version`), Biome (`biome.json`), vitest with v8 coverage, wrangler. No build step: wrangler bundles
  `src/worker.ts` on deploy.
- Releases: release-please on `main` bumps `package.json`, `src/version.ts` and `CHANGELOG.md`.

## Layout

- `src/worker.ts`: the Worker entry; `/mcp` goes to a per-request MCP handler, any other path is 404.
- `src/server.ts`: `createMndexServer(env)` and its tools. Today only `mndex_status`.
- `src/env.ts`: the Worker bindings. `src/version.ts`: name and version.
- `scripts/wrangler.mjs`: builds `.wrangler/app.wrangler.json` from `app.env` and runs wrangler.
- `docs/discovery-prompt.md`: the source-discovery brief. Its outputs: `sources/registry.yaml`,
  `docs/sources/<id>.md`, `docs/schema/normalized.md`, `docs/coverage.md`, `docs/tool-ideas.md`,
  `docs/endpoint-catalog.md`, `docs/progress.md`, `samples/<id>/`, `fixtures/<id>.json`.

## Commands

```sh
pnpm lint                              # Biome lint and format check; `pnpm exec biome check --write` fixes
pnpm typecheck                         # src
pnpm typecheck:tests                   # src, tests, vitest.config.ts
pnpm test                              # whole suite (vitest run)
pnpm test tests/x.test.ts              # named test files
pnpm test:watch                        # vitest in watch mode
pnpm test:coverage                     # whole suite, fails below 100%
pnpm worker:dev                        # local Worker through op run and app.env
pnpm worker:deploy                     # deploy through op run and app.env
```

## Gotchas

- `app.env` holds only 1Password references (vault and item `MNdex`) and is committed. Every field in
  `CLOUDFLARE_SETTINGS` (`scripts/wrangler.mjs`) must be filled or deploy refuses.
- `/mcp` has no auth yet. Every record served is public; add auth before the paid alerts tier.
