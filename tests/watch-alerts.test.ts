import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { alertDigest, emailAlerts } from '../src/billing/alert-email.js';
import { ITEMS_PER_CUSTOMER, pushAlerts, signWebhook } from '../src/billing/alert-webhook.js';
import { CHANGES_PER_ITEM, recordFinishedTick } from '../src/billing/alerts.js';
import { createCustomer } from '../src/billing/keys.js';
import type { Caller } from '../src/billing/metering.js';
import { PLANS, type PlanId } from '../src/billing/plans.js';
import type { Env } from '../src/env.js';
import { ANONYMOUS, callTool, failingDb, type ToolResult } from './bid-rows.js';
import { createTestDb } from './d1.js';

const DATABASE_FAILED = 'The database could not answer; try again shortly.';
const CREATED = '2026-12-07T10:00:00Z';
const TICK = '2026-12-07T11:00:00Z';
const BEFORE = '2026-12-07T09:00:00Z';
const PROVENANCE = { fetched_at: TICK, content_hash: 'h' };

let db: D1Database;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(CREATED));
  db = createTestDb();
});

afterEach(() => {
  vi.useRealTimers();
});

async function customer(plan: PlanId = 'pro'): Promise<Caller> {
  const id = await createCustomer(db, `c${Math.random()}@example.com`, CREATED);
  await db.prepare('UPDATE customers SET plan = ? WHERE id = ?').bind(plan, id).run();
  return { subject: `customer:${id}`, customerId: id, plan: PLANS[plan] };
}

function insert(table: string, row: Record<string, unknown>) {
  const columns = Object.keys(row);
  return db
    .prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .bind(...Object.values(row))
    .run();
}

const call = (caller: Caller, name: string, args: Record<string, unknown> = {}) => callTool(db, name, args, undefined, caller);

function body(result: ToolResult) {
  const [content] = result.content as { text: string }[];
  return JSON.parse(content.text);
}

function errorText(result: ToolResult): string {
  expect(result.isError).toBe(true);
  return (result.content as { text: string }[])[0].text;
}

describe('mndex_watch_add', () => {
  it('needs a key, then a paid plan', async () => {
    expect(errorText(await call(ANONYMOUS, 'mndex_watch_add', { kind: 'parcel_pin', value: 'P1' }))).toBe(
      'Watchlists need an API key; see the plans at https://mndex.example/',
    );
    expect(errorText(await call(await customer('free'), 'mndex_watch_add', { kind: 'parcel_pin', value: 'P1' }))).toBe(
      'Watchlists and alerts need the Pro or Business plan: https://mndex.example/',
    );
  });

  it('adds each kind, normalizing contractor names, and returns an existing item instead of a duplicate', async () => {
    const pro = await customer();
    expect(body(await call(pro, 'mndex_watch_add', { kind: 'contractor_name', value: ' Acme Builders, LLC ' }))).toEqual({
      added: { id: 1, kind: 'contractor_name', value: 'ACME BUILDERS', county_fips: null, city: null },
    });
    expect(body(await call(pro, 'mndex_watch_add', { kind: 'contractor_name', value: 'acme builders' }))).toEqual({
      already_watched: { id: 1, kind: 'contractor_name', value: 'ACME BUILDERS', county_fips: null, city: null },
    });
    expect(body(await call(pro, 'mndex_watch_add', { kind: 'bid_search', county_fips: '27053', city: 'Edina' }))).toEqual({
      added: { id: 2, kind: 'bid_search', value: '', county_fips: '27053', city: 'Edina' },
    });
    expect(body(await call(pro, 'mndex_watch_add', { kind: 'bid_search', county_fips: '27053', city: 'Edina' })).already_watched.id).toBe(
      2,
    );
    const { results } = await db.prepare('SELECT customer_id, created_at, checked_at FROM watch_items').all();
    expect(results).toEqual([
      { customer_id: pro.customerId, created_at: CREATED, checked_at: null },
      { customer_id: pro.customerId, created_at: CREATED, checked_at: null },
    ]);
  });

  it('adds a search of words alone with no county or city', async () => {
    const pro = await customer();
    expect(body(await call(pro, 'mndex_watch_add', { kind: 'permit_search', value: ' roof ' }))).toEqual({
      added: { id: 1, kind: 'permit_search', value: 'roof', county_fips: null, city: null },
    });
  });

  it('refuses bad input', async () => {
    const pro = await customer();
    const refuse = async (args: Record<string, unknown>) => errorText(await call(pro, 'mndex_watch_add', args));
    expect(await refuse({ kind: 'license_number', value: 'BC1', city: 'Edina' })).toBe(
      'county_fips and city apply only to bid_search and permit_search',
    );
    expect(await refuse({ kind: 'parcel_pin' })).toBe('parcel_pin needs a value');
    expect(await refuse({ kind: 'contractor_name', value: '!!' })).toBe('the contractor name has no letters or digits');
    expect(await refuse({ kind: 'permit_search', value: '  ' })).toBe('a search needs words, a county or a city');
  });

  it('stores a license number upper-cased and trimmed, as DLI writes it', async () => {
    const result = await call(await customer(), 'mndex_watch_add', { kind: 'license_number', value: ' bc1 ' });
    expect(body(result).added).toMatchObject({ kind: 'license_number', value: 'BC1' });
  });

  it('refuses a search city with no letters or digits', async () => {
    const result = await call(await customer(), 'mndex_watch_add', { kind: 'bid_search', city: '..' });
    expect(errorText(result)).toBe('city has no letters or digits');
  });

  it("stops at the plan's watch item limit", async () => {
    const pro = await customer();
    const other = await customer();
    for (let n = 0; n < PLANS.pro.watchItems; n += 1) {
      await insert('watch_items', { customer_id: pro.customerId, kind: 'parcel_pin', value: `P${n}`, created_at: CREATED });
    }
    expect(errorText(await call(pro, 'mndex_watch_add', { kind: 'parcel_pin', value: 'NEW' }))).toBe(
      'The Pro plan allows 250 watch items; remove one or upgrade: https://mndex.example/',
    );
    expect(body(await call(other, 'mndex_watch_add', { kind: 'parcel_pin', value: 'NEW' })).added.value).toBe('NEW');
  });

  it('reports a database failure as a tool error', async () => {
    const pro = await customer();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = { prepare: () => ({ bind: () => ({ first: () => Promise.reject(new Error('D1 down')) }) }) } as unknown as D1Database;
    const result = await callTool(broken, 'mndex_watch_add', { kind: 'parcel_pin', value: 'P' }, undefined, pro);
    expect(errorText(result)).toBe(DATABASE_FAILED);
    expect(log).toHaveBeenCalledWith('[mndex] watch_add failed: D1 down');
    log.mockRestore();
  });
});

describe('mndex_watch_list and mndex_watch_remove', () => {
  it("lists only the caller's items, in pages, with the webhook URL", async () => {
    const pro = await customer();
    const other = await customer();
    await insert('watch_items', { customer_id: other.customerId, kind: 'parcel_pin', value: 'THEIRS', created_at: CREATED });
    for (let n = 0; n < 101; n += 1) {
      await insert('watch_items', { customer_id: pro.customerId, kind: 'parcel_pin', value: `P${n}`, created_at: CREATED });
    }
    const first = body(await call(pro, 'mndex_watch_list'));
    expect(first).toMatchObject({ plan: 'Pro', watch_item_limit: 250, webhook_url: null, next_cursor: '101' });
    expect(first.items).toHaveLength(100);
    expect(first.items[0]).toEqual({
      id: 2,
      kind: 'parcel_pin',
      value: 'P0',
      county_fips: null,
      city: null,
      created_at: CREATED,
      checked_at: null,
    });
    const second = body(await call(pro, 'mndex_watch_list', { cursor: first.next_cursor }));
    expect(second.items.map((item: { value: string }) => item.value)).toEqual(['P100']);
    expect(second.next_cursor).toBeNull();
  });

  it('lets any keyed customer list and remove, but only their own items', async () => {
    const free = await customer('free');
    const other = await customer();
    await insert('watch_items', { customer_id: free.customerId, kind: 'parcel_pin', value: 'MINE', created_at: CREATED });
    await insert('watch_items', { customer_id: other.customerId, kind: 'parcel_pin', value: 'THEIRS', created_at: CREATED });
    expect(errorText(await call(ANONYMOUS, 'mndex_watch_list'))).toMatch(/^Watchlists need an API key/);
    expect(errorText(await call(ANONYMOUS, 'mndex_watch_remove', { id: 1 }))).toMatch(/^Watchlists need an API key/);
    expect(errorText(await call(free, 'mndex_watch_remove', { id: 2 }))).toBe('no watch item 2 on this account');
    expect(body(await call(free, 'mndex_watch_remove', { id: 1 }))).toEqual({ removed: 1 });
    expect(await db.prepare('SELECT value FROM watch_items').raw()).toEqual([['THEIRS']]);
  });

  it('reports database failures as tool errors', async () => {
    const pro = await customer();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = failingDb(new Error('D1 down'));
    expect(errorText(await callTool(broken, 'mndex_watch_list', {}, undefined, pro))).toBe(DATABASE_FAILED);
    const remove = { prepare: () => ({ bind: () => ({ first: () => Promise.reject(new Error('D1 down')) }) }) } as unknown as D1Database;
    expect(errorText(await callTool(remove, 'mndex_watch_remove', { id: 1 }, undefined, pro))).toBe(DATABASE_FAILED);
    expect(log.mock.calls).toEqual([['[mndex] watch_list failed: D1 down'], ['[mndex] watch_remove failed: D1 down']]);
    log.mockRestore();
  });
});

describe('mndex_alert_webhook', () => {
  it('sets an https URL with a new secret shown once, and clears it', async () => {
    const pro = await customer();
    const set = body(await call(pro, 'mndex_alert_webhook', { url: 'https://hooks.example/mndex' }));
    expect(set).toMatchObject({
      webhook_url: 'https://hooks.example/mndex',
      signing_secret: expect.stringMatching(/^whsec_[0-9a-f]{64}$/),
    });
    const stored = await db.prepare('SELECT webhook_url, webhook_secret FROM customers WHERE id = ?').bind(pro.customerId).first();
    expect(stored).toEqual({ webhook_url: 'https://hooks.example/mndex', webhook_secret: set.signing_secret });
    expect(body(await call(pro, 'mndex_watch_list')).webhook_url).toBe('https://hooks.example/mndex');
    expect(body(await call(pro, 'mndex_alert_webhook'))).toEqual({ webhook_url: null });
    expect(await db.prepare('SELECT webhook_url, webhook_secret FROM customers WHERE id = ?').bind(pro.customerId).first()).toEqual({
      webhook_url: null,
      webhook_secret: null,
    });
  });

  it('refuses plain http, credentials, junk, and setting one on Free', async () => {
    const pro = await customer();
    for (const url of ['http://hooks.example/', 'https://user:pw@hooks.example/', 'not a url']) {
      expect(errorText(await call(pro, 'mndex_alert_webhook', { url }))).toBe('url must be an https:// URL with no user name or password');
    }
    for (const url of [
      'https://localhost/',
      'https://LOCALHOST./x',
      'https://api.localhost/',
      'https://127.0.0.1/',
      'https://2130706433/',
      'https://10.0.0.5:8443/',
      'https://169.254.169.254/latest/meta-data/',
      'https://[::1]/',
      'https://[fd00::1]/',
      'https://metadata.google.internal/',
      'https://printer.local/',
      'https://intranet/',
    ]) {
      expect(errorText(await call(pro, 'mndex_alert_webhook', { url }))).toBe(
        'url must name a public host by its domain name, not an IP address, localhost or an internal name',
      );
    }
    expect(await db.prepare('SELECT webhook_url FROM customers WHERE id = ?').bind(pro.customerId).first('webhook_url')).toBeNull();
    const free = await customer('free');
    expect(errorText(await call(free, 'mndex_alert_webhook', { url: 'https://hooks.example/' }))).toMatch(/need the Pro or Business plan/);
    expect(body(await call(free, 'mndex_alert_webhook'))).toEqual({ webhook_url: null });
  });

  it('reports a database failure as a tool error', async () => {
    const pro = await customer();
    const broken = { prepare: () => ({ bind: () => ({ run: () => Promise.reject(new Error('D1 down')) }) }) } as unknown as D1Database;
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(errorText(await callTool(broken, 'mndex_alert_webhook', {}, undefined, pro))).toBe(DATABASE_FAILED);
    expect(log).toHaveBeenCalledWith('[mndex] alert_webhook failed: D1 down');
    log.mockRestore();
  });
});

const fakeEmail = (send: SendEmail['send'] = async () => ({ messageId: 'm1' })) => ({ send: vi.fn(send) }) as unknown as SendEmail;
const EMAIL_ENV = (email: SendEmail = fakeEmail()) => ({ EMAIL: email, EMAIL_FROM: ' alerts@mndex.example ' });

describe('mndex_alert_email', () => {
  const callEmail = (caller: Caller, args: Record<string, unknown> = {}, env: Partial<Env> = EMAIL_ENV()) =>
    callTool(db, 'mndex_alert_email', args, undefined, caller, env);
  const stored = (caller: Caller) =>
    db.prepare('SELECT alert_email FROM customers WHERE id = ?').bind(caller.customerId).first('alert_email');

  it('sets a plain address and clears it', async () => {
    const pro = await customer();
    expect(body(await callEmail(pro, { email: ' pat@mail.example.com ' }))).toEqual({
      alert_email: 'pat@mail.example.com',
      notice: 'New alerts go to this address as one digest at most once a day. Call mndex_alert_email with no email to stop.',
    });
    expect(await stored(pro)).toBe('pat@mail.example.com');
    expect(body(await callEmail(pro))).toEqual({ alert_email: null });
    expect(await stored(pro)).toBeNull();
  });

  it('saves the address but says delivery is off when the server has no EMAIL binding or sender', async () => {
    const pro = await customer();
    for (const env of [{}, { EMAIL: fakeEmail(), EMAIL_FROM: ' ' }, { EMAIL_FROM: 'alerts@mndex.example' }]) {
      expect(body(await callEmail(pro, { email: 'pat@example.com' }, env)).notice).toMatch(
        /^The address is saved, but email delivery is not switched on yet on this server/,
      );
    }
    expect(await stored(pro)).toBe('pat@example.com');
  });

  it('refuses anything but one plain address, and an address over 254 characters', async () => {
    const pro = await customer();
    for (const email of [
      '',
      'pat',
      'pat@',
      '@example.com',
      'pat@example',
      'pat@example.com, eve@example.com',
      'Pat <pat@example.com>',
      'pat@exa mple.com',
      'pat@[127.0.0.1]',
    ]) {
      expect(errorText(await callEmail(pro, { email }))).toBe('email must be one plain address, like name@example.com');
    }
    expect(errorText(await callEmail(pro, { email: `${'a'.repeat(243)}@example.com` }))).toMatch(/254/);
    expect(await stored(pro)).toBeNull();
  });

  it('needs a key, and a paid plan to set an address', async () => {
    expect(errorText(await callEmail(ANONYMOUS))).toMatch(/^Watchlists need an API key/);
    const free = await customer('free');
    expect(errorText(await callEmail(free, { email: 'pat@example.com' }))).toMatch(/need the Pro or Business plan/);
    expect(await stored(free)).toBeNull();
    expect(body(await callEmail(free))).toEqual({ alert_email: null });
  });

  it('reports a database failure as a tool error', async () => {
    const pro = await customer();
    const broken = { prepare: () => ({ bind: () => ({ run: () => Promise.reject(new Error('D1 down')) }) }) } as unknown as D1Database;
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(errorText(await callTool(broken, 'mndex_alert_email', {}, undefined, pro))).toBe(DATABASE_FAILED);
    expect(log).toHaveBeenCalledWith('[mndex] alert_email failed: D1 down');
    log.mockRestore();
  });
});

describe('alertDigest', () => {
  const source = { id: 'mndot-lettings', name: 'MnDOT <Lettings>', link: 'https://x.example/?a=1&b=2', as_of: TICK };
  const change = (fields: Record<string, unknown>) => ({ record: 'bid', change: 'new', at: TICK, source, ...fields });
  const digest = alertDigest(
    [
      {
        watch: { id: 1, kind: 'bid_search', value: '', county_fips: '27053', city: 'Edina' },
        since: CREATED,
        changes: [change({ title: 'Bridge <script>alert("x")</script> & deck' })],
        more: true,
      },
      {
        watch: { id: 2, kind: 'license_number', value: 'BC1', county_fips: null, city: null },
        since: CREATED,
        changes: [
          change({
            record: 'license',
            change: 'status_changed',
            license_number: 'BC1',
            name: "O'Brien Co",
            old_value: 'issued',
            new_value: 'expired',
          }),
          change({ record: 'license', change: 'added', license_number: 'BC1', old_value: null, new_value: 'issued' }),
          change({ record: 'license', change: 'removed', license_number: 'BC1', old_value: 'issued', new_value: null }),
        ],
        more: false,
      },
    ],
    TICK,
  );

  it('counts every change in the subject', () => {
    expect(digest.subject).toBe('MNdex: 4 new alerts');
  });

  it('lists each watch item and each change with its source name, link and as-of date, then how to stop', () => {
    expect(digest.text).toBe(
      `New MNdex alerts up to ${TICK}.

bid search: (any) (county 27053, Edina)
- bid new: Bridge <script>alert("x")</script> & deck
  MnDOT <Lettings>, as of ${TICK}: https://x.example/?a=1&b=2
More changes than fit here; call mndex_alerts or the read tools for the rest.

license number: BC1
- license status changed (issued to expired): O'Brien Co, BC1
  MnDOT <Lettings>, as of ${TICK}: https://x.example/?a=1&b=2
- license added (none to issued): BC1
  MnDOT <Lettings>, as of ${TICK}: https://x.example/?a=1&b=2
- license removed (issued to none): BC1
  MnDOT <Lettings>, as of ${TICK}: https://x.example/?a=1&b=2

To stop these emails, call mndex_alert_email with no email.
`,
    );
  });

  it('escapes every value in the HTML', () => {
    expect(digest.html).toContain('<li>bid new: Bridge &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; deck<br>');
    expect(digest.html).toContain(`<a href="https://x.example/?a=1&amp;b=2">MnDOT &lt;Lettings&gt;, as of ${TICK}</a>`);
    expect(digest.html).toContain('O&#39;Brien Co');
    expect(digest.html).toContain('<h2>bid search: (any) (county 27053, Edina)</h2>');
    expect(digest.html).toContain('<p>To stop these emails, call mndex_alert_email with no email.</p>');
    expect(digest.html).not.toContain('<script>');
  });
});

describe('emailAlerts', () => {
  async function optedIn(plan: PlanId = 'pro', email = 'pat@example.com') {
    const caller = await customer(plan);
    await db.prepare('UPDATE customers SET alert_email = ? WHERE id = ?').bind(email, caller.customerId).run();
    return caller;
  }
  const marks = () => db.prepare('SELECT customer_id, emailed_at FROM watch_items ORDER BY id').raw();
  const sentAt = (caller: Caller) =>
    db.prepare('SELECT alert_emailed_at FROM customers WHERE id = ?').bind(caller.customerId).first('alert_emailed_at');

  it('does nothing while email is off, not even a query', async () => {
    const email = fakeEmail();
    const broken = {
      prepare: () => {
        throw new Error('no query expected');
      },
    } as unknown as D1Database;
    await emailAlerts({ DB: broken } as Env);
    await emailAlerts({ DB: broken, EMAIL: email } as Env);
    await emailAlerts({ DB: broken, EMAIL: email, EMAIL_FROM: ' ' } as Env);
    await emailAlerts({ DB: broken, EMAIL_FROM: 'alerts@mndex.example' } as Env);
    expect(email.send).not.toHaveBeenCalled();
  });

  it('does nothing before the first finished tick', async () => {
    const email = fakeEmail();
    await watch(await optedIn(), 'parcel_pin', '27053-P1');
    await emailAlerts({ DB: db, ...EMAIL_ENV(email) } as Env);
    expect(email.send).not.toHaveBeenCalled();
  });

  it('emails each opted-in paid customer one digest, then waits 24 hours before the next', async () => {
    const pro = await optedIn();
    const free = await optedIn('free', 'free@example.com');
    const quiet = await optedIn('business', 'quiet@example.com');
    const unset = await customer();
    await seedRecords();
    await watch(pro, 'parcel_pin', '27053-P1');
    await watch(free, 'parcel_pin', '27053-P1');
    await watch(quiet, 'parcel_pin', 'QUIET');
    await watch(unset, 'parcel_pin', '27053-P1');
    await recordFinishedTick(db, TICK);
    const email = fakeEmail();
    const env = { DB: db, ...EMAIL_ENV(email) } as Env;
    await emailAlerts(env);
    expect(email.send).toHaveBeenCalledOnce();
    const [message] = vi.mocked(email.send).mock.calls[0] as [EmailMessageBuilder];
    expect(message).toMatchObject({ to: 'pat@example.com', from: 'alerts@mndex.example', subject: 'MNdex: 2 new alerts' });
    expect(message.text).toContain('parcel changed: 27053-P1');
    expect(await marks()).toEqual([
      [pro.customerId, TICK],
      [free.customerId, null],
      [quiet.customerId, TICK],
      [unset.customerId, null],
    ]);
    expect(await sentAt(pro)).toBe(CREATED);
    expect(await sentAt(quiet)).toBeNull();

    const later = '2026-12-07T12:00:00Z';
    await insert('permits', {
      source_id: 'logis-epermits',
      ...PROVENANCE,
      source_record_id: 'R9',
      permit_number: 'R9',
      first_seen_at: later,
      changed_at: later,
      status: 'issued',
      state_pin: '27053-P1',
    });
    vi.setSystemTime(new Date(later));
    await recordFinishedTick(db, later);
    await emailAlerts(env);
    expect(email.send).toHaveBeenCalledOnce();

    vi.setSystemTime(new Date('2026-12-08T10:00:00Z'));
    await emailAlerts(env);
    expect(email.send).toHaveBeenCalledTimes(2);
    const [next] = vi.mocked(email.send).mock.calls[1] as [EmailMessageBuilder];
    expect(next.subject).toBe('MNdex: 1 new alert');
    expect(await sentAt(pro)).toBe('2026-12-08T10:00:00Z');
  });

  it('starts no email that could end past the stop time it is given, and leaves its items to the next tick', async () => {
    const pro = await optedIn();
    await seedRecords();
    await watch(pro, 'parcel_pin', '27053-P1');
    await recordFinishedTick(db, TICK);
    const email = fakeEmail();
    const env = { DB: db, ...EMAIL_ENV(email) } as Env;
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await emailAlerts(env, Date.now() + 5_000);
    expect(log).toHaveBeenCalledWith('[mndex] alert emails left to the next tick: 1 customer');
    log.mockRestore();
    expect(email.send).not.toHaveBeenCalled();
    expect(await marks()).toEqual([[pro.customerId, null]]);
    await emailAlerts(env, Date.now() + 60_000);
    expect(email.send).toHaveBeenCalledOnce();
  });

  it('logs a failed send without the address, keeps the cursor and retries next tick', async () => {
    const pro = await optedIn();
    await seedRecords();
    await watch(pro, 'parcel_pin', '27053-P1');
    await recordFinishedTick(db, TICK);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failing = fakeEmail(async () => {
      throw new Error('recipient pat@example.com rejected');
    });
    await emailAlerts({ DB: db, ...EMAIL_ENV(failing) } as Env);
    expect(log.mock.calls).toEqual([[`[mndex] alert email for customer ${pro.customerId} failed: recipient <address> rejected`]]);
    log.mockRestore();
    expect(await marks()).toEqual([[pro.customerId, null]]);
    expect(await sentAt(pro)).toBeNull();
    const email = fakeEmail();
    await emailAlerts({ DB: db, ...EMAIL_ENV(email) } as Env);
    expect(email.send).toHaveBeenCalledOnce();
    expect(await marks()).toEqual([[pro.customerId, TICK]]);
  });

  // The EMAIL binding takes no abort signal; a send that never settles must not hold the tick past its stop time.
  it('gives up on a send after 10 seconds, waits a day before the next digest and keeps its changes for it', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date(CREATED));
    const pro = await optedIn();
    await seedRecords();
    await watch(pro, 'parcel_pin', '27053-P1');
    await recordFinishedTick(db, TICK);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const hung = fakeEmail(() => new Promise(() => {}));
    const done = emailAlerts({ DB: db, ...EMAIL_ENV(hung) } as Env);
    await vi.advanceTimersByTimeAsync(10_000);
    await done;
    expect(log.mock.calls).toEqual([
      [`[mndex] alert email for customer ${pro.customerId} did not finish in 10 s; its changes go in the next digest`],
    ]);
    log.mockRestore();
    expect(await marks()).toEqual([[pro.customerId, null]]);
    expect(await sentAt(pro)).toBe('2026-12-07T10:00:10Z');
    const email = fakeEmail();
    await emailAlerts({ DB: db, ...EMAIL_ENV(email) } as Env);
    expect(email.send).not.toHaveBeenCalled();
    vi.setSystemTime(new Date('2026-12-08T10:00:11Z'));
    await emailAlerts({ DB: db, ...EMAIL_ENV(email) } as Env);
    expect(email.send).toHaveBeenCalledOnce();
    expect(await marks()).toEqual([[pro.customerId, TICK]]);
  });
});

async function seedRecords() {
  const license = {
    source_id: 'dli-licenses',
    ...PROVENANCE,
    first_seen_at: BEFORE,
    changed_at: TICK,
    holder_kind: 'business',
    status: 'expired',
  };
  await insert('licenses', {
    ...license,
    source_record_id: 'BC1',
    license_number: 'BC1',
    name: 'Acme Builders LLC',
    name_norm: 'ACME BUILDERS',
  });
  await insert('licenses', { ...license, source_record_id: 'BC2', license_number: 'BC2', name: 'Other Co', name_norm: 'OTHER' });
  await insert('license_events', {
    license_number: 'BC1',
    event: 'status_changed',
    old_value: 'issued',
    new_value: 'expired',
    observed_at: TICK,
  });
  await insert('license_events', { license_number: 'BC1', event: 'added', observed_at: BEFORE });
  await insert('license_events', { license_number: 'BC2', event: 'status_changed', observed_at: TICK });
  const permit = { source_id: 'logis-epermits', ...PROVENANCE, status: 'issued', city_name: 'Edina', county_fips: '27053' };
  await insert('permits', {
    ...permit,
    source_record_id: 'R1',
    permit_number: 'R1',
    first_seen_at: TICK,
    changed_at: TICK,
    permit_type: 'Roofing',
    state_pin: '27053-P1',
    contractor_name: 'Acme Builders',
    contractor_name_norm: 'ACME BUILDERS',
    valuation_cents: 1234500,
    detail_url: 'https://epermits.example/R1',
  });
  await insert('permits', {
    ...permit,
    source_record_id: 'R2',
    permit_number: 'R2',
    first_seen_at: BEFORE,
    changed_at: TICK,
    description: 'roof',
  });
  await insert('permits', {
    ...permit,
    source_record_id: 'R3',
    permit_number: 'R3',
    first_seen_at: BEFORE,
    changed_at: BEFORE,
    state_pin: '27053-P1',
  });
  const permitId = await db.prepare("SELECT id FROM permits WHERE permit_number = 'R2'").first<number>('id');
  await insert('permit_contacts', {
    source_id: 'logis-epermits',
    permit_id: permitId,
    role: 'contractor',
    name: 'Acme',
    license_number: 'BC1',
  });
  await insert('parcels', {
    source_id: 'metrogis-parcels',
    ...PROVENANCE,
    source_record_id: 'P1',
    first_seen_at: BEFORE,
    changed_at: TICK,
    state_pin: '27053-P1',
    county_pin: 'P1',
    county_fips: '27053',
    owner_name: 'Pat Owner',
    sale_value_cents: 30000000,
  });
  const bid = { source_id: 'mndot-lettings', ...PROVENANCE, changed_at: TICK, status: 'open', county_fips: '27053' };
  await insert('opportunities', { ...bid, source_record_id: 'B1', first_seen_at: TICK, title: 'Bridge repair' });
  await insert('opportunities', { ...bid, source_record_id: 'B2', first_seen_at: BEFORE, title: 'Bridge painting' });
  await insert('opportunities', { ...bid, source_record_id: 'B3', first_seen_at: TICK, title: 'Bridge deck', removed_at: TICK });
  await insert('opportunities', { ...bid, source_record_id: 'B4', first_seen_at: TICK, title: 'Road work' });
  await insert('contract_awards', {
    source_id: 'mndot-lettings',
    ...PROVENANCE,
    source_record_id: 'A1',
    first_seen_at: TICK,
    changed_at: TICK,
    title: 'Paving',
    awardee_name: 'Acme Builders LLC',
    awardee_name_norm: 'ACME BUILDERS',
    award_cents: 500000,
  });
}

async function watch(caller: Caller, kind: string, value: string, extra: Record<string, unknown> = {}) {
  await insert('watch_items', { customer_id: caller.customerId, kind, value, created_at: CREATED, ...extra });
}

const changesOf = (alerts: { watch: { kind: string }; changes: { record: string; change: string }[] }[], kind: string) =>
  alerts.find((alert) => alert.watch.kind === kind)?.changes.map((change) => `${change.record}:${change.change}`);

describe('mndex_alerts', () => {
  it('needs a paid plan and says when no ingest run has finished', async () => {
    expect(errorText(await call(await customer('free'), 'mndex_alerts'))).toMatch(/need the Pro or Business plan/);
    expect(body(await call(await customer(), 'mndex_alerts'))).toEqual({
      notice: 'No ingest run has finished yet, so there are no alerts.',
      as_of: null,
      alerts: [],
      items_pending: 0,
    });
  });

  it("reports each watch item's changes up to the last finished tick, then nothing until the next one", async () => {
    const pro = await customer();
    await seedRecords();
    await watch(pro, 'license_number', 'BC1');
    await watch(pro, 'contractor_name', 'ACME BUILDERS');
    await watch(pro, 'parcel_pin', '27053-P1');
    await watch(pro, 'bid_search', 'bridge', { county: '27053' });
    await watch(pro, 'permit_search', 'roof', { city: 'edina' });
    await watch(pro, 'parcel_pin', 'QUIET');
    await recordFinishedTick(db, TICK);
    const first = body(await call(pro, 'mndex_alerts'));
    expect(first).toMatchObject({ as_of: TICK, items_checked: 6, items_pending: 0 });
    expect(changesOf(first.alerts, 'license_number')).toEqual(['license:status_changed', 'permit:changed']);
    expect(changesOf(first.alerts, 'contractor_name')).toEqual(['contract_award:new', 'license:status_changed', 'permit:new']);
    expect(changesOf(first.alerts, 'parcel_pin')).toEqual(['parcel:changed', 'permit:new']);
    expect(changesOf(first.alerts, 'bid_search')).toEqual(['bid:new']);
    expect(changesOf(first.alerts, 'permit_search')).toEqual(['permit:new']);
    expect(first.alerts).toHaveLength(5);
    const statusChange = first.alerts[0].changes[0];
    expect(statusChange).toEqual({
      record: 'license',
      change: 'status_changed',
      at: TICK,
      license_number: 'BC1',
      name: 'Acme Builders LLC',
      dba_name: null,
      license_type: null,
      status: 'expired',
      expires_on: null,
      old_value: 'issued',
      new_value: 'expired',
      source: expect.objectContaining({ id: 'dli-licenses', as_of: TICK }),
    });
    const permit = first.alerts[1].changes[2];
    expect(permit).toMatchObject({ permit_number: 'R1', valuation_dollars: 12345, source: { link: 'https://epermits.example/R1' } });
    expect(first.alerts.find((alert: { watch: { kind: string } }) => alert.watch.kind === 'bid_search').changes[0].title).toBe(
      'Bridge repair',
    );
    expect(await db.prepare('SELECT DISTINCT checked_at FROM watch_items').raw()).toEqual([[TICK]]);

    const again = body(await call(pro, 'mndex_alerts'));
    expect(again).toMatchObject({ alerts: [], items_checked: 0, items_pending: 0 });
  });

  it('checks the least recently checked items first, a page at a time', async () => {
    const pro = await customer();
    await watch(pro, 'parcel_pin', 'A', { checked_at: '2026-12-07T10:30:00Z' });
    await watch(pro, 'parcel_pin', 'B');
    await recordFinishedTick(db, TICK);
    const first = body(await call(pro, 'mndex_alerts', { limit: 1 }));
    expect(first).toMatchObject({ items_checked: 1, items_pending: 1 });
    expect(await db.prepare("SELECT checked_at FROM watch_items WHERE value = 'B'").first('checked_at')).toBe(TICK);
    expect(body(await call(pro, 'mndex_alerts', { limit: 1 }))).toMatchObject({ items_checked: 1, items_pending: 0 });
  });

  it('skips items added after the last finished tick', async () => {
    const pro = await customer();
    await watch(pro, 'parcel_pin', 'LATE', { created_at: '2026-12-07T11:30:00Z' });
    await recordFinishedTick(db, TICK);
    expect(body(await call(pro, 'mndex_alerts'))).toMatchObject({ items_checked: 0, items_pending: 0 });
    expect(await db.prepare('SELECT checked_at FROM watch_items').first('checked_at')).toBeNull();
  });

  it('counts the items that wait for the next ingest run, and says so', async () => {
    const pro = await customer();
    await watch(pro, 'parcel_pin', 'EARLY');
    await watch(pro, 'parcel_pin', 'LATE', { created_at: '2026-12-07T11:30:00Z' });
    await recordFinishedTick(db, TICK);
    const first = body(await call(pro, 'mndex_alerts'));
    expect(first).toMatchObject({ items_checked: 1, items_pending: 0, items_waiting: 1 });
    expect(first.notice).toContain('items_waiting');
    expect(body(await call(pro, 'mndex_alerts'))).toMatchObject({ items_checked: 0, items_pending: 0, items_waiting: 2 });
  });

  it('matches a watched contractor name by its first words, like mndex_contractor_profile', async () => {
    const pro = await customer();
    await seedRecords();
    await watch(pro, 'contractor_name', 'ACME');
    await recordFinishedTick(db, TICK);
    const { alerts } = body(await call(pro, 'mndex_alerts'));
    expect(changesOf(alerts, 'contractor_name')).toEqual(['contract_award:new', 'license:status_changed', 'permit:new']);
  });

  it('alerts on a license number watched before numbers were upper-cased', async () => {
    const pro = await customer();
    await seedRecords();
    await watch(pro, 'license_number', 'bc1');
    await recordFinishedTick(db, TICK);
    const { alerts } = body(await call(pro, 'mndex_alerts'));
    expect(changesOf(alerts, 'license_number')).toEqual(['license:status_changed', 'permit:changed']);
  });

  it('matches a saved search city however St., St or Saint is written', async () => {
    const pro = await customer();
    const fresh = { ...PROVENANCE, first_seen_at: TICK, changed_at: TICK, city_name: 'St. Cloud' };
    await insert('permits', { ...fresh, source_id: 'st-cloud-permits', source_record_id: 'S1', permit_number: 'S1', status: 'issued' });
    await insert('opportunities', { ...fresh, source_id: 'st-cloud-bids', source_record_id: 'O1', title: 'Sweeping', status: 'open' });
    await watch(pro, 'permit_search', '', { city: 'Saint Cloud' });
    await watch(pro, 'bid_search', '', { city: 'ST CLOUD' });
    await recordFinishedTick(db, TICK);
    const { alerts } = body(await call(pro, 'mndex_alerts'));
    expect(changesOf(alerts, 'permit_search')).toEqual(['permit:new']);
    expect(changesOf(alerts, 'bid_search')).toEqual(['bid:new']);
  });

  it(`caps each item at ${CHANGES_PER_ITEM} changes and says there are more`, async () => {
    const pro = await customer();
    for (let n = 0; n <= CHANGES_PER_ITEM; n += 1) {
      await insert('opportunities', {
        source_id: 'mndot-lettings',
        ...PROVENANCE,
        source_record_id: `B${n}`,
        first_seen_at: TICK,
        changed_at: TICK,
        status: 'open',
        title: `Job ${n}`,
      });
    }
    await watch(pro, 'bid_search', 'job');
    await recordFinishedTick(db, TICK);
    const [alert] = body(await call(pro, 'mndex_alerts')).alerts;
    expect(alert.changes).toHaveLength(CHANGES_PER_ITEM);
    expect(alert.more).toBe(true);
    expect(alert.since).toBe(CREATED);
  });

  it('reports a database failure as a tool error', async () => {
    const pro = await customer();
    const broken = { prepare: () => ({ first: () => Promise.reject(new Error('D1 down')) }) } as unknown as D1Database;
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(errorText(await callTool(broken, 'mndex_alerts', {}, undefined, pro))).toBe(DATABASE_FAILED);
    expect(log).toHaveBeenCalledWith('[mndex] alerts failed: D1 down');
    log.mockRestore();
  });
});

describe('pushAlerts', () => {
  async function hooked(plan: PlanId = 'pro', url = 'https://hooks.example/a') {
    const caller = await customer(plan);
    await db.prepare("UPDATE customers SET webhook_url = ?, webhook_secret = 'whsec_test' WHERE id = ?").bind(url, caller.customerId).run();
    return caller;
  }

  it('does nothing before the first finished tick', async () => {
    const fetcher = vi.fn<typeof fetch>();
    await watch(await hooked(), 'parcel_pin', '27053-P1');
    await pushAlerts(db, fetcher);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("POSTs each paid customer's new alerts, signed with their secret, and moves their push mark", async () => {
    const pro = await hooked();
    const free = await hooked('free', 'https://hooks.example/free');
    const quiet = await hooked('business', 'https://hooks.example/quiet');
    await seedRecords();
    await watch(pro, 'parcel_pin', '27053-P1');
    await watch(free, 'parcel_pin', '27053-P1');
    await watch(quiet, 'parcel_pin', 'QUIET');
    await recordFinishedTick(db, TICK);
    const fetcher = vi.fn<typeof fetch>(async () => new Response('ok'));
    await pushAlerts(db, fetcher);
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = fetcher.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://hooks.example/a');
    const sent = JSON.parse(init.body as string);
    expect(sent.as_of).toBe(TICK);
    expect(sent.alerts[0].changes.map((change: { record: string }) => change.record)).toEqual(['parcel', 'permit']);
    const signature = (init.headers as Record<string, string>)['MNdex-Signature'];
    const t = Number(/^t=(\d+),/.exec(signature)?.[1]);
    expect(signature).toBe(await signWebhook('whsec_test', init.body as string, t));
    const marks = await db.prepare('SELECT customer_id, pushed_at FROM watch_items ORDER BY id').raw();
    expect(marks).toEqual([
      [pro.customerId, TICK],
      [free.customerId, null],
      [quiet.customerId, TICK],
    ]);
    fetcher.mockClear();
    await pushAlerts(db, fetcher);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('logs a failed POST and retries it next tick', async () => {
    const pro = await hooked();
    await seedRecords();
    await watch(pro, 'parcel_pin', '27053-P1');
    await recordFinishedTick(db, TICK);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await pushAlerts(
      db,
      vi.fn<typeof fetch>(async () => new Response('no', { status: 500 })),
    );
    expect(log).toHaveBeenCalledWith(`[mndex] alert webhook for customer ${pro.customerId} failed: HTTP 500`);
    log.mockRestore();
    expect(await db.prepare('SELECT pushed_at FROM watch_items').first('pushed_at')).toBeNull();
    const fetcher = vi.fn<typeof fetch>(async () => new Response('ok'));
    await pushAlerts(db, fetcher);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  // A webhook may take its full 10 s timeout, so none starts when it could end past the tick's stop time.
  it('starts no webhook that could end past the stop time it is given, and leaves its items to the next tick', async () => {
    const pro = await hooked();
    await seedRecords();
    await watch(pro, 'parcel_pin', '27053-P1');
    await recordFinishedTick(db, TICK);
    const fetcher = vi.fn<typeof fetch>(async () => new Response('ok'));
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await pushAlerts(db, fetcher, Date.now() + 5_000);
    expect(log).toHaveBeenCalledWith('[mndex] alert webhooks left to the next tick: 1 customer');
    log.mockRestore();
    expect(fetcher).not.toHaveBeenCalled();
    expect(await db.prepare('SELECT pushed_at FROM watch_items').first('pushed_at')).toBeNull();
    await pushAlerts(db, fetcher, Date.now() + 60_000);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it(`checks at most ${ITEMS_PER_CUSTOMER} items per customer a tick and carries the rest to the next`, async () => {
    const pro = await hooked();
    for (let n = 0; n <= ITEMS_PER_CUSTOMER; n += 1) await watch(pro, 'parcel_pin', `P${n}`);
    await recordFinishedTick(db, TICK);
    const unpushed = () => db.prepare('SELECT count(*) AS n FROM watch_items WHERE pushed_at IS NULL').first('n');
    await pushAlerts(db, vi.fn<typeof fetch>());
    expect(await unpushed()).toBe(1);
    await pushAlerts(db, vi.fn<typeof fetch>());
    expect(await unpushed()).toBe(0);
  });

  it('signs like Stripe: hex HMAC-SHA256 of "<t>.<body>"', async () => {
    const expected = createHmac('sha256', 'whsec_test').update('1765000000.{"a":1}').digest('hex');
    expect(await signWebhook('whsec_test', '{"a":1}', 1765000000)).toBe(`t=1765000000,v1=${expected}`);
  });
});
