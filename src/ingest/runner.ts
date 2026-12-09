import { DurableObject } from 'cloudflare:workers';
import type { Env } from '../env.js';
import { runIngest } from './scheduler.js';

// Cron Triggers run in any data center, and some source sites refuse or time out outside the US, so the cron hands
// each tick to this object in the US jurisdiction. It has no fetch handler, so only the Worker's own binding reaches it.
export class IngestRunner extends DurableObject<Env> {
  private running = false;

  async run(scheduledTime: number): Promise<void> {
    if (this.running) {
      console.error('[mndex] ingest tick skipped: the previous tick is still running');
      return;
    }
    this.running = true;
    try {
      await runIngest(this.env, new Date(scheduledTime));
    } finally {
      this.running = false;
    }
  }
}
