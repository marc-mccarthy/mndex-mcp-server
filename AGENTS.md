# MNdex

Created: 2026-12-06 · Last updated: 2026-12-24

## Commands

```sh
pnpm install
pnpm lint                              # Biome lint and format check; `pnpm exec biome check --write` fixes
pnpm format                            # Biome format, written in place
pnpm format:check                      # Biome format, check only
pnpm typecheck                         # src
pnpm typecheck:tests                   # src, tests, vitest.config.ts
pnpm test                              # whole suite (vitest run)
pnpm test tests/x.test.ts              # named test files
pnpm test:watch                        # vitest in watch mode
pnpm test:coverage                     # whole suite, fails below 100%
pnpm test:mutate --mutate src/a.ts     # StrykerJS on the named files (vitest.stryker.config.ts skips local-smoke when sources.ts is mutated)
pnpm tracker                           # write docs/endpoint-tracker.html and open it
pnpm capture <id> <url>                # record one page's endpoints (headless Chrome)
pnpm capture <id> --playwright <name>  # record what a playwright-cli session has requested so far
pnpm discover                          # unattended discovery and build sessions until ALL PARTS COMPLETE
pnpm local:smoke                       # whole Worker locally (local D1, test keys, one tick); no account, no op
pnpm local:live                        # every loader once against the live sources, locally; slow, polite
pnpm local:live --only <id,id>         # just those sources, into .wrangler/local-live-only/
pnpm local:serve                       # serve the local:live data at 127.0.0.1:8787/mcp; no account, no op
pnpm local:prod-data                   # local code on the production D1 at 127.0.0.1:8788/mcp; writes are real
pnpm deploy:local                      # local Worker, production settings, migrated local D1 with no data (op run)
pnpm deploy:prod                       # migrations, secrets and deploy through op run and app.prod.env
pnpm deploy:dev                        # the same for the dev copy, through app.dev.env
pnpm logs:prod                         # stream production logs (op run)
pnpm logs:dev                          # stream the dev copy's logs (op run)
pnpm smoke:prod                        # check production at the item's MCP_URL (op run; no API key)
pnpm smoke:dev                         # the same for the dev copy
pnpm health:prod <file>                # the smoke checks plus mndex_status, written as a report to <file> (op run)
pnpm eval <questions.json> <results.json>  # eval cases against MCP_URL with EVAL_API_KEY
```

## Conventions

- A migration must only add to the schema. A deploy runs migrations before the new code, and a rollback changes
  code only.
- Bump the version in `package.json` and `src/version.ts` together by hand; `tests/version-sync.test.ts` checks
  that they match.
- No workflow opens a pull request: GitHub Actions may not open pull requests in this repo.
- A change to how a live tool matches or shapes its answer ships with a migration that empties `live_cache` (as
  `0021_clear_live_cache.sql` does). Live tools cache answers there for up to 24 hours under a key with no code
  version.

## Gotchas

- D1 bills a written row once more for every index whose column is in the `SET` list, changed or not. A loader saves
  a record through `recordUpsert` (`src/ingest/upsert.ts`): an unchanged record gets only `fetched_at` touched (1
  billed row); a plain `ON CONFLICT ... DO UPDATE` over every column costs 4 to 11. `tests/ingest-upsert.test.ts`
  fails a loader that skips it.
- Every field in `CLOUDFLARE_SETTINGS` (`scripts/wrangler.mjs`) must be filled or deploy refuses.
  `OAUTH_KV_NAMESPACE_ID` is one of them.
- `OBSERVABILITY_HEAD_SAMPLING_RATE` is `1.0` in both items, never `1`: `op run` hides every setting's value in
  output, and a value of `1` hid every digit 1 in the CI log.
- `WORKERS_DEV` and `PREVIEW_URLS` are `false` in both items: the mccorlabs.com addresses are the only way in.
- `pnpm discover` never runs under `op`; its request delay is `REQUEST_DELAY_MS` in `scripts/discover.mjs`.
- CI runs `scripts/prod-smoke.mjs` and `scripts/prod-health.mjs` directly, with `MCP_URL` from the repository
  variables (`MCP_URL` on `main`, `DEV_MCP_URL` on `develop`), not through `op`.
- `SOURCE_REQUEST_DELAY_MS` and `SOURCE_USER_AGENT` become Worker vars; production ingestion paces and identifies
  itself with them, separate from discovery's delay. `agentFor` in `src/ingest/fetch.ts` changes the User-Agent
  for two hosts that refuse it: Oracle BI gets ` Firefox/156.0` appended (`docs/sources/mmb-transparency.md`),
  and Eagan gets it without its `Mozilla/5.0 (compatible; ...)` wrapper (`docs/sources/eagan-bids.md`).
- `PRO_PAYMENT_LINK`, `BUSINESS_PAYMENT_LINK` (`https://` only) and `EMAIL_FROM` are optional and have no field or
  env line yet. To set one, add the field to both items and its line to both env files. The links become Worker
  vars. Email alerts are off until `EMAIL_FROM` is set; it needs a domain onboarded in Cloudflare Email Service.
  Only then does `scripts/wrangler.mjs` add the `EMAIL` `send_email` binding and the `EMAIL_FROM` var.
- `pnpm capture` needs Google Chrome (or `CHROME_PATH`); the Playwright mode needs `playwright-cli` on
  `PATH`. `pnpm discover` needs `claude` on `PATH` and a claude.ai login: it drops `ANTHROPIC_API_KEY`
  and `CLAUDE_CODE_SUBAGENT_MODEL_FORCE`, loads only project settings, and allows only its `ALLOWED_TOOLS`.
- Biome skips `captures/`, `samples/` and Markdown under `docs/` (`biome.json`): the discovery run writes
  them, and their raw data and table padding would otherwise fail `pnpm lint` for every build chunk. It skips
  `evals/results/` too, which `pnpm eval` writes.
- `/oauth/mcp` is the claude.ai sign-in endpoint; `/mcp` (key or no key) and `/mcp/k/<key>` never see OAuth tokens.
  The OAuth resource is the request's origin plus `/oauth/mcp`, so tokens work only on the host that issued them, and
  plain http is refused except on loopback.
- `COMPATIBILITY_FLAGS` in the `MNdex MCP Server Prod` item is `nodejs_compat,global_fetch_strictly_public`, and
  `localConfig` matches. The second flag turns on Client ID Metadata Documents and makes every outbound `fetch` go
  to the public internet.
- `/mcp` without a key is open on the Free limits, per IP. Calls with no `CF-Connecting-IP` header (local runs)
  share one `unknown` IP count.
- `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` are Worker secrets: each deploy uploads the non-empty ones
  through `--secrets-file`, and they never enter the built config. They are the one exception to "deploy refuses
  an empty setting": the fields must exist in both items (`op run` fails on a missing field) but may be empty,
  and a deploy then leaves the secret out and the Worker keeps its earlier value. Stripe code throws when one is
  unset. Tests mock `fetch` and never call Stripe.
- `src/worker.ts` exports only its default handler and the `IngestRunner` Durable Object class: workerd treats every
  named export of the main module as an entrypoint, which a Durable Object class is, and refuses to start on a plain
  constant. Vitest cannot catch this; `pnpm local:smoke` does.
- `scripts/wrangler.mjs` declares `IngestRunner` through `exports` (`INGEST_RUNNER`), not the legacy `migrations`
  array; wrangler refuses both together. workerd refuses jurisdictions ("Jurisdiction restrictions are not implemented
  in workerd"), so every local config (`localConfig`, and `devConfig` for `pnpm deploy:local`) sets the var
  `INGEST_JURISDICTION=none`; production never sets it, so the deployed ingest always runs in the `us` jurisdiction.
