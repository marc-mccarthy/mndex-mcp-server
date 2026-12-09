import { beforeEach, describe, expect, it, vi } from 'vitest';

const runIngestMock = vi.fn<(env: unknown, now: Date) => Promise<void>>();
vi.mock('../src/ingest/scheduler.js', () => ({ runIngest: (env: unknown, now: Date) => runIngestMock(env, now) }));

import type { Env } from '../src/env.js';
import { IngestRunner } from '../src/ingest/runner.js';

const ENV = { SOURCE_USER_AGENT: 'test' } as Env;
const SCHEDULED = Date.parse('2026-12-09T08:00:00Z');
const runner = () => new IngestRunner({} as DurableObjectState, ENV);

beforeEach(() => {
  runIngestMock.mockReset();
});

describe('IngestRunner', () => {
  it('runs the ingest once at the scheduled time', async () => {
    runIngestMock.mockResolvedValue();
    await runner().run(SCHEDULED);
    expect(runIngestMock).toHaveBeenCalledTimes(1);
    expect(runIngestMock).toHaveBeenCalledWith(ENV, new Date(SCHEDULED));
  });

  it('skips a second call while a tick is still running, and logs one line', async () => {
    let finish = () => {};
    runIngestMock.mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const object = runner();
    const first = object.run(SCHEDULED);
    await object.run(SCHEDULED + 3_600_000);
    expect(runIngestMock).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('[mndex] ingest tick skipped: the previous tick is still running');
    finish();
    await first;
    log.mockRestore();
  });

  it('runs again after a tick that failed, and passes the failure to the caller', async () => {
    runIngestMock.mockRejectedValueOnce(new Error('D1 is down')).mockResolvedValueOnce();
    const object = runner();
    await expect(object.run(SCHEDULED)).rejects.toThrow('D1 is down');
    await object.run(SCHEDULED + 3_600_000);
    expect(runIngestMock).toHaveBeenCalledTimes(2);
    expect(runIngestMock).toHaveBeenLastCalledWith(ENV, new Date(SCHEDULED + 3_600_000));
  });
});
