import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CLOUDFLARE_SETTINGS, PROD_DATA_WARNING, WORKER_SECRETS } from '../scripts/wrangler.mjs';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const lines = (path: string) => read(path).replace(/\n$/, '').split('\n');
const keys = (path: string) => lines(path).map((line) => line.split('=')[0]);

describe('app.prod.env and app.dev.env', () => {
  it.each([
    ['app.prod.env', 'MNdex MCP Server Prod'],
    ['app.dev.env', 'MNdex MCP Server Dev'],
  ])('%s holds only references to the field of the same name in %s', (path, item) => {
    for (const line of lines(path)) {
      const name = line.split('=')[0];
      expect(line).toBe(`${name}="op://MNdex MCP Server/${item}/${name}"`);
      expect(name).toMatch(/^[A-Z][A-Z0-9_]*$/);
    }
  });

  it('hold the same keys in the same order, with every setting a deploy needs', () => {
    expect(keys('app.dev.env')).toEqual(keys('app.prod.env'));
    expect(keys('app.prod.env')).toEqual(
      expect.arrayContaining([...CLOUDFLARE_SETTINGS, ...WORKER_SECRETS, 'CLOUDFLARE_API_TOKEN', 'MCP_URL']),
    );
  });
});

describe('package.json scripts', () => {
  const scripts = (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts;

  it('the production-data warning names the script that prints it', () => {
    const name = PROD_DATA_WARNING.split(' ')[0];
    expect(scripts[name]).toContain('scripts/wrangler.mjs prod-data');
  });

  it('runs or deploys the app only through deploy:local, deploy:dev and deploy:prod, each copy with its own env file', () => {
    expect(scripts['deploy:prod']).toBe('op run --env-file=app.prod.env -- node scripts/wrangler.mjs deploy');
    expect(scripts['deploy:dev']).toBe('op run --env-file=app.dev.env -- node scripts/wrangler.mjs deploy');
    expect(scripts['deploy:local']).toBe('op run --env-file=app.dev.env -- node scripts/wrangler.mjs dev');
    for (const [name, command] of Object.entries(scripts)) {
      expect(name).not.toMatch(/^(deploy|dev|start|local|logs:local|worker:.*|prod:.*)$/);
      if (name.endsWith(':prod')) expect(command).toContain('--env-file=app.prod.env');
      if (name.endsWith(':dev')) expect(command).toContain('--env-file=app.dev.env');
    }
  });
});
