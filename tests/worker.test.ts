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

import { DurableObject } from 'cloudflare:workers';
import { createApiKey, createCustomer } from '../src/billing/keys.js';
import { type Access, MCP_PATH, type Meter } from '../src/billing/metering.js';
import type { Env } from '../src/env.js';
import worker from '../src/worker.js';
import { createTestDb } from './d1.js';

let ENV: Env;
const CTX = {} as ExecutionContext;
const fetchWorker = (path: string) =>
  worker.fetch(new Request(`https://mndex.example${path}`) as Parameters<typeof worker.fetch>[0], ENV, CTX);

beforeEach(() => {
  ENV = { DB: createTestDb() } as Env;
  handlers.length = 0;
  createMndexServerMock.mockReset();
});

function accessOf(handler: (typeof handlers)[number]): Access {
  handler.factory();
  expect(createMndexServerMock).toHaveBeenCalledWith(ENV, expect.objectContaining({ upgradeUrl: 'https://mndex.example/' }));
  return createMndexServerMock.mock.calls[0][1] as Access;
}

const meterOf = async (handler: (typeof handlers)[number]): Promise<Meter> => accessOf(handler).meter;

describe('worker', () => {
  it('exports only the default handler and the ingest Durable Object class, as workerd rejects other named exports', async () => {
    const module = await import('../src/worker.js');
    expect(Object.keys(module).sort()).toEqual(['IngestRunner', 'default']);
    expect(module.IngestRunner.prototype).toBeInstanceOf(DurableObject);
  });

  it('hands /mcp to an MCP handler built for this request, metered per IP on the Free plan', async () => {
    const response = await fetchWorker(MCP_PATH);
    expect(await response.text()).toBe('from the handler');
    expect(handlers).toHaveLength(1);
    const meter = await meterOf(handlers[0]);
    expect(await meter()).toBeNull();
    expect(await ENV.DB.prepare('SELECT subject, calls FROM usage').first()).toEqual({ subject: expect.stringMatching(/^ip:/), calls: 1 });
  });

  it('meters a /mcp/k/<key> call against its customer and links the upgrade page', async () => {
    const customerId = await createCustomer(ENV.DB, 'a@example.com', '2026-12-07T00:00:00Z');
    const { key } = await createApiKey(ENV.DB, customerId, '2026-12-07T00:00:00Z');
    await ENV.DB.prepare('INSERT INTO usage (subject, day, calls) VALUES (?, ?, 25)')
      .bind(`customer:${customerId}`, new Date().toISOString().slice(0, 10))
      .run();
    await fetchWorker(`/mcp/k/${key}`);
    expect(accessOf(handlers[0]).caller.customerId).toBe(customerId);
    const refusal = await (await meterOf(handlers[0]))();
    expect(JSON.stringify(refusal)).toContain('Upgrade for more: https://mndex.example/');
  });

  it('answers 401 for a bad key without starting MCP', async () => {
    const response = await fetchWorker('/mcp/k/mndex_nope');
    expect(response.status).toBe(401);
    expect(handlers).toHaveLength(0);
  });

  it('logs MCP errors to stderr', async () => {
    await fetchWorker(MCP_PATH);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    handlers[0].options.onerror(new Error('bad request'));
    expect(log).toHaveBeenCalledWith('[mndex] mcp error: bad request');
    log.mockRestore();
  });

  it('runs the ingest tick in the US-only Durable Object at the scheduled time and keeps the Worker alive for it', async () => {
    const ran = Promise.resolve();
    const run = vi.fn(() => ran);
    const getByName = vi.fn(() => ({ run }));
    const jurisdiction = vi.fn(() => ({ getByName }));
    ENV.INGEST_RUNNER = { jurisdiction } as unknown as Env['INGEST_RUNNER'];
    const waitUntil = vi.fn();
    const scheduledTime = Date.parse('2026-12-06T15:00:00Z');
    await worker.scheduled({ scheduledTime, cron: '0 * * * *' } as ScheduledController, ENV, { waitUntil } as unknown as ExecutionContext);
    expect(jurisdiction).toHaveBeenCalledWith('us');
    expect(getByName).toHaveBeenCalledWith('ingest');
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(scheduledTime);
    expect(waitUntil).toHaveBeenCalledWith(ran);
  });

  it('runs the tick in the object outside any jurisdiction when INGEST_JURISDICTION is none, as workerd has none locally', async () => {
    const run = vi.fn(async () => {});
    const getByName = vi.fn(() => ({ run }));
    const jurisdiction = vi.fn();
    ENV.INGEST_RUNNER = { jurisdiction, getByName } as unknown as Env['INGEST_RUNNER'];
    ENV.INGEST_JURISDICTION = 'none';
    const scheduledTime = Date.parse('2026-12-06T15:00:00Z');
    await worker.scheduled({ scheduledTime, cron: '0 * * * *' } as ScheduledController, ENV, {
      waitUntil: vi.fn(),
    } as unknown as ExecutionContext);
    expect(jurisdiction).not.toHaveBeenCalled();
    expect(getByName).toHaveBeenCalledWith('ingest');
    expect(run).toHaveBeenCalledWith(scheduledTime);
  });

  it('runs no ingest and logs one line when MNDEX_INGEST is off (local:prod-data, local:serve)', async () => {
    const jurisdiction = vi.fn();
    ENV.INGEST_RUNNER = { jurisdiction } as unknown as Env['INGEST_RUNNER'];
    const waitUntil = vi.fn();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    ENV.MNDEX_INGEST = 'off';
    await worker.scheduled({ scheduledTime: Date.parse('2026-12-06T15:00:00Z'), cron: '0 * * * *' } as ScheduledController, ENV, {
      waitUntil,
    } as unknown as ExecutionContext);
    expect(jurisdiction).not.toHaveBeenCalled();
    expect(waitUntil).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('[mndex] scheduled tick skipped: MNDEX_INGEST is off');
    log.mockRestore();
  });

  it('routes /stripe/webhook to the signature check and /welcome to the checkout page', async () => {
    ENV.STRIPE_WEBHOOK_SECRET = 'whsec_test';
    const webhook = await worker.fetch(
      new Request('https://mndex.example/stripe/webhook', { method: 'POST', body: '{}' }) as Parameters<typeof worker.fetch>[0],
      ENV,
      CTX,
    );
    expect(await webhook.json()).toEqual({ error: 'bad or expired Stripe-Signature' });
    const welcome = await fetchWorker('/welcome');
    expect(welcome.status).toBe(400);
    expect(await welcome.text()).toContain('no valid checkout session');
    const put = await worker.fetch(
      new Request('https://mndex.example/welcome', { method: 'PUT' }) as Parameters<typeof worker.fetch>[0],
      ENV,
      CTX,
    );
    expect(put.status).toBe(405);
    expect(handlers).toHaveLength(0);
  });

  it('serves the public pages and the signup form', async () => {
    expect(await (await fetchWorker('/')).text()).toContain('<h2>Plans</h2>');
    expect(await (await fetchWorker('/terms')).text()).toContain('not a consumer reporting agency');
    expect(await (await fetchWorker('/privacy')).text()).toContain('SHA-256 hash');
    expect(await (await fetchWorker('/signup')).text()).toContain('<form method="post" action="/signup">');
    expect(await (await fetchWorker('/billing')).text()).toContain('<form method="post" action="/billing">');
    expect(handlers).toHaveLength(0);
  });

  it('answers 405 for a public page asked for with any method but GET or HEAD', async () => {
    const response = await worker.fetch(
      new Request('https://mndex.example/terms', { method: 'POST' }) as Parameters<typeof worker.fetch>[0],
      ENV,
      CTX,
    );
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('GET, HEAD');
  });

  it('answers 404 for any other path', async () => {
    const response = await fetchWorker('/nope');
    expect(response.status).toBe(404);
    expect(handlers).toHaveLength(0);
  });
});
