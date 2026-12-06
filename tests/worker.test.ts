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

const runIngestMock = vi.fn(async () => {});
vi.mock('../src/ingest/scheduler.js', () => ({ runIngest: (...args: unknown[]) => runIngestMock(...(args as [])) }));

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

  it('runs the ingest tick at the scheduled time and keeps the Worker alive for it', async () => {
    const waitUntil = vi.fn();
    const scheduledTime = Date.parse('2026-12-06T15:00:00Z');
    await worker.scheduled({ scheduledTime, cron: '0 * * * *' } as ScheduledController, ENV, { waitUntil } as unknown as ExecutionContext);
    expect(runIngestMock).toHaveBeenCalledWith(ENV, new Date(scheduledTime));
    expect(waitUntil).toHaveBeenCalledWith(expect.any(Promise));
  });

  it('answers 404 for any other path', async () => {
    const response = await fetchWorker('/');
    expect(response.status).toBe(404);
    expect(handlers).toHaveLength(0);
  });
});
