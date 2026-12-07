import { describe, expect, it } from 'vitest';
import { connectHelp, SERVE_PERSIST, SERVE_PORT, serveArgs } from '../scripts/local-serve.mjs';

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
    expect(args).not.toContain('--test-scheduled');
    expect(SERVE_PERSIST).toBe('.wrangler/local-live');
  });
});

describe('connectHelp', () => {
  it('gives the local MCP URL and the Claude Code command to add it', () => {
    const help = connectHelp(9000);
    expect(help).toContain('http://127.0.0.1:9000/mcp');
    expect(help).toContain('claude mcp add --transport http mndex-local http://127.0.0.1:9000/mcp');
  });
});
