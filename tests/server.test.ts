import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import type { Env } from '../src/env.js';
import { createMndexServer } from '../src/server.js';
import { VERSION } from '../src/version.js';

function envWith(first: () => Promise<unknown>): Env {
  return { DB: { prepare: () => ({ first }) } } as unknown as Env;
}

async function callStatus(env: Env) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMndexServer(env).connect(serverSide);
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientSide);
  const tools = await client.listTools();
  const result = await client.callTool({ name: 'mndex_status', arguments: {} });
  await client.close();
  return { tools, result };
}

describe('mndex_status', () => {
  it('is the only tool and is read-only', async () => {
    const { tools } = await callStatus(envWith(async () => ({ 1: 1 })));
    expect(tools.tools.map((tool) => tool.name)).toEqual(['mndex_status']);
    expect(tools.tools[0].annotations?.readOnlyHint).toBe(true);
  });

  it('reports the version and a database that answers', async () => {
    const { result } = await callStatus(envWith(async () => ({ 1: 1 })));
    expect(result.isError).toBe(false);
    expect(result.content).toEqual([
      { type: 'text', text: JSON.stringify({ server: 'mndex-mcp-server', version: VERSION, database: 'ok' }) },
    ]);
  });

  it('reports a database error as a tool error', async () => {
    const { result } = await callStatus(
      envWith(async () => {
        throw new Error('D1 unavailable');
      }),
    );
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([
      { type: 'text', text: JSON.stringify({ server: 'mndex-mcp-server', version: VERSION, database: 'error: D1 unavailable' }) },
    ]);
  });

  it('reports a non-Error rejection as text', async () => {
    const { result } = await callStatus(envWith(() => Promise.reject('down')));
    expect(result.content).toEqual([
      { type: 'text', text: JSON.stringify({ server: 'mndex-mcp-server', version: VERSION, database: 'error: down' }) },
    ]);
  });
});
