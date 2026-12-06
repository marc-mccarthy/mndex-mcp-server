import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { VERSION } from '../src/version.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

describe('version sync', () => {
  it('src/version.ts matches package.json', () => {
    expect(VERSION).toBe(pkg.version);
  });
});
