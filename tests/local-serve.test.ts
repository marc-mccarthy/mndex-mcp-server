import { describe, expect, it } from 'vitest';
import { liveConfig } from '../scripts/local-live.mjs';
import { connectHelp, SERVE_PERSIST, SERVE_PORT, serveArgs, serveConfig } from '../scripts/local-serve.mjs';

describe('serveArgs', () => {
  it('serves the local:live database locally on loopback, never remote and never firing the ingest', () => {
    const args = serveArgs('/c.json', '/repo/.wrangler/local-live');
    expect(args).toEqual([
      'exec',
      'wrangler',
      'dev',
      '--local',
      '--persist-to',
      '/repo/.wrangler/local-live',
      '--config',
      '/c.json',
      '--ip',
      '127.0.0.1',
      '--port',
      String(SERVE_PORT),
    ]);
    expect(args).not.toContain('--remote');
    expect(SERVE_PERSIST).toBe('.wrangler/local-live');
  });
});

describe('serveConfig', () => {
  it('is the local:live config with the ingest switched off, so serving never fetches the live sites', () => {
    const config = serveConfig('/repo');
    expect(config).toEqual({ ...liveConfig('/repo'), vars: { ...liveConfig('/repo').vars, MNDEX_INGEST: 'off' } });
    expect(config).not.toHaveProperty('triggers');
    expect(liveConfig('/repo').vars).not.toHaveProperty('MNDEX_INGEST');
  });
});

describe('connectHelp', () => {
  it('gives the local MCP URL and the Claude Code command to add it', () => {
    const help = connectHelp(9000);
    expect(help).toContain('http://127.0.0.1:9000/mcp');
    expect(help).toContain('claude mcp add --transport http mndex-local http://127.0.0.1:9000/mcp');
  });
});
