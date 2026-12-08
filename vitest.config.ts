import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// `pnpm test:coverage` fails below 100%; plain `pnpm test` skips coverage for speed.
export default defineConfig({
  // The OAuth library imports `cloudflare:workers`, which exists only in workerd; inlining it lets the alias apply.
  resolve: { alias: { 'cloudflare:workers': fileURLToPath(new URL('./tests/cloudflare-workers.ts', import.meta.url)) } },
  test: {
    server: { deps: { inline: ['@cloudflare/workers-oauth-provider'] } },
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      thresholds: {
        lines: 100,
        functions: 100,
        branches: 100,
        statements: 100,
      },
    },
  },
});
