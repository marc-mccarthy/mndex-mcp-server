// Node has no `cloudflare:workers`; the OAuth library imports only this class from it, to recognise entrypoint handlers.
export class WorkerEntrypoint {}

// The ingest runner extends this; workerd passes the object's state and the Worker's env.
export class DurableObject<Env = unknown> {
  protected ctx: unknown;
  protected env: Env;

  constructor(ctx: unknown, env: Env) {
    this.ctx = ctx;
    this.env = env;
  }
}
