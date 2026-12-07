import { describe, expect, it } from 'vitest';
import { smokeUrls } from '../scripts/prod-smoke.mjs';

describe('smokeUrls', () => {
  it('derives the site root and the OAuth URLs from the /mcp URL', () => {
    const { home, mcp, oauthMcp, oauthMetadata } = smokeUrls(' https://mndex.example/mcp ');
    expect(home.href).toBe('https://mndex.example/');
    expect(mcp.href).toBe('https://mndex.example/mcp');
    expect(oauthMcp.href).toBe('https://mndex.example/oauth/mcp');
    expect(oauthMetadata.href).toBe('https://mndex.example/.well-known/oauth-protected-resource/oauth/mcp');
  });

  it('refuses an empty or missing MCP_URL', () => {
    expect(() => smokeUrls(undefined)).toThrow('MCP_URL is empty');
    expect(() => smokeUrls('  ')).toThrow('MCP_URL is empty');
  });

  it('refuses a value that is not a URL', () => {
    expect(() => smokeUrls('mndex.example/mcp')).toThrow('MCP_URL is not a URL: "mndex.example/mcp"');
  });

  it('refuses anything but an https URL ending in /mcp', () => {
    for (const url of [
      'http://mndex.example/mcp',
      'https://mndex.example/',
      'https://mndex.example/mcp/',
      'https://mndex.example/mcp?key=x',
    ]) {
      expect(() => smokeUrls(url)).toThrow(`MCP_URL must be an https:// URL ending in /mcp, got "${url}"`);
    }
  });
});
