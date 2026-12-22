import { readFileSync } from 'node:fs';
import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';
import base from './vitest.config.js';

// tests/local-smoke.test.ts parses src/tools/sources.ts as text, which fails once Stryker instruments that file.
const sourcesMutated = readFileSync(new URL('./src/tools/sources.ts', import.meta.url), 'utf8').includes('stryMutAct_9fa48');

export default sourcesMutated
  ? mergeConfig(base, defineConfig({ test: { exclude: [...configDefaults.exclude, 'tests/local-smoke.test.ts'] } }))
  : base;
