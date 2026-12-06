import { beforeEach, describe, expect, it, vi } from 'vitest';

const handlers: { factory: () => unknown; options: { onerror: (error: Error) => void }; fetch: ReturnType<typeof vi.fn> }[] = [];
vi.mock('@modelcontextprotocol/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@modelcontextprotocol/server')>()),
  createMcpHandler: (factory: () => unknown, options: { onerror: (error: Error) => void }) => {
    const handler = { factory, options, fetch: vi.fn(async () => new Response('from the handler')) };
    handlers.push(handler);
    return handler;
  },
}));

const createMndexServerMock = vi.fn();
vi.mock('../src/server.js', () => ({ createMndexServer: (...args: unknown[]) => createMndexServerMock(...args) }));

import type { Env } from '../src/env.js';
import worker, { MCP_PATH } from '../src/worker.js';

const ENV = { marker: 'env' } as unknown as Env;
const fetchWorker = (path: string) => worker.fetch(new Request(`https://mndex.example${path}`) as Parameters<typeof worker.fetch>[0], ENV);

beforeEach(() => {
  handlers.length = 0;
  createMndexServerMock.mockReset();
});

describe('worker', () => {
  it('hands /mcp to an MCP handler built for this request', async () => {
    const response = await fetchWorker(MCP_PATH);
    expect(await response.text()).toBe('from the handler');
    expect(handlers).toHaveLength(1);
    handlers[0].factory();
    expect(createMndexServerMock).toHaveBeenCalledWith(ENV);
  });

  it('logs MCP errors to stderr', async () => {
    await fetchWorker(MCP_PATH);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    handlers[0].options.onerror(new Error('bad request'));
    expect(log).toHaveBeenCalledWith('[mndex] mcp error: bad request');
    log.mockRestore();
  });

  it('answers 404 for any other path', async () => {
    const response = await fetchWorker('/');
    expect(response.status).toBe(404);
    expect(handlers).toHaveLength(0);
  });
});
