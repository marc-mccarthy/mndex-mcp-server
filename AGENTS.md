# MNdex

Created: 2026-12-06 · Last updated: 2026-12-24

## Commands

```sh
pnpm install
pnpm lint                              # Biome lint and format check; `pnpm exec biome check --write` fixes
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
pnpm local:prod                        # local code on the production D1 at 127.0.0.1:8788/mcp; writes are real
pnpm deploy:local                      # local Worker, production settings, migrated local D1 with no data (op run)
pnpm deploy:prod                       # migrations, secrets and deploy through op run and app.prod.env
pnpm deploy:dev                        # the same for the dev copy, through app.dev.env
pnpm logs:prod                         # stream production logs (op run)
pnpm prod:smoke                        # check production at MCP_URL (no API key)
pnpm prod:health <file>                # the smoke checks plus mndex_status, written as a report to <file>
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

- Every field in `CLOUDFLARE_SETTINGS` (`scripts/wrangler.mjs`) must be filled or deploy refuses.
  `OAUTH_KV_NAMESPACE_ID` is one of them.
- `app.prod.env` and `app.dev.env` hold a few plain values beside the 1Password references.
  `scripts/discover.mjs` reads `DISCOVERY_REQUEST_DELAY_MS` straight from `app.prod.env`, because the unattended
  run never calls `op`. `OBSERVABILITY_HEAD_SAMPLING_RATE` is plain because `op run` hides every secret's value
  in output, and a secret of `1` hid every digit 1 in the CI log.
- `SOURCE_REQUEST_DELAY_MS` and `SOURCE_USER_AGENT` become Worker vars; production ingestion paces and identifies
  itself with them, separate from discovery's delay. `agentFor` in `src/ingest/fetch.ts` changes the User-Agent
  for two hosts that refuse it: Oracle BI gets ` Firefox/156.0` appended (`docs/sources/mmb-transparency.md`),
  and Eagan gets it without its `Mozilla/5.0 (compatible; ...)` wrapper (`docs/sources/eagan-bids.md`).
- `PRO_PAYMENT_LINK` and `BUSINESS_PAYMENT_LINK` (optional, `https://` only) are Worker vars too.
- Email alerts are off until `EMAIL_FROM` (optional, not in `CLOUDFLARE_SETTINGS`) is set in `app.prod.env`; it
  needs a domain onboarded in Cloudflare Email Service. Only then does `scripts/wrangler.mjs` add the `EMAIL`
  `send_email` binding and the `EMAIL_FROM` var.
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
  through `--secrets-file`, and they never enter the built config. Stripe code throws when one is unset. Tests
  mock `fetch` and never call Stripe.
- `src/worker.ts` exports only its default handler and the `IngestRunner` Durable Object class: workerd treats every
  named export of the main module as an entrypoint, which a Durable Object class is, and refuses to start on a plain
  constant. Vitest cannot catch this; `pnpm local:smoke` does.
- `scripts/wrangler.mjs` declares `IngestRunner` through `exports` (`INGEST_RUNNER`), not the legacy `migrations`
  array; wrangler refuses both together. workerd refuses jurisdictions ("Jurisdiction restrictions are not implemented
  in workerd"), so every local config (`localConfig`, and `devConfig` for `pnpm deploy:local`) sets the var
  `INGEST_JURISDICTION=none`; production never sets it, so the deployed ingest always runs in the `us` jurisdiction.
