import { defineConfig } from 'vitest/config';

// `pnpm test:coverage` fails below 100%; plain `pnpm test` skips coverage for speed.
export default defineConfig({
  test: {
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
