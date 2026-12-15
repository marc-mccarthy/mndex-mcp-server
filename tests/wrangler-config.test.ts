import { describe, expect, it } from 'vitest';
import {
  buildConfig,
  CLOUDFLARE_SETTINGS,
  childEnv,
  deployArgs,
  devConfig,
  devMigrationsArgs,
  INGEST_RUNNER,
  migrationsArgs,
  PROD_DATA_PORT,
  PROD_DATA_WARNING,
  prodDataArgs,
  prodDataConfig,
  WORKER_SECRETS,
  workerSecrets,
} from '../scripts/wrangler.mjs';

const ENV = {
  CLOUDFLARE_ACCOUNT_ID: 'acct',
  WORKER_NAME: 'mndex',
  COMPATIBILITY_DATE: '2026-11-01',
  COMPATIBILITY_FLAGS: 'nodejs_compat, ',
  D1_DATABASE_NAME: 'mndex',
  D1_DATABASE_ID: 'db-id',
  OAUTH_KV_NAMESPACE_ID: 'kv-id',
  WORKERS_DEV: 'true',
  PREVIEW_URLS: 'false',
  OBSERVABILITY_ENABLED: 'true',
  OBSERVABILITY_HEAD_SAMPLING_RATE: '0.5',
  OBSERVABILITY_LOGS_PERSIST: 'false',
  OBSERVABILITY_INVOCATION_LOGS: 'true',
  OBSERVABILITY_TRACES_ENABLED: 'false',
  CRON_SCHEDULE: '0 * * * *',
  SOURCE_REQUEST_DELAY_MS: '1000',
  SOURCE_USER_AGENT: ' MNdex/0.1 (+owner) ',
};

describe('buildConfig', () => {
  it('builds the Worker config with the D1, OAuth KV and ingest Durable Object bindings and a 5-minute CPU limit', () => {
    expect(buildConfig(ENV, '/repo')).toEqual({
      name: 'mndex',
      account_id: 'acct',
      main: '/repo/src/worker.ts',
      compatibility_date: '2026-11-01',
      compatibility_flags: ['nodejs_compat'],
      d1_databases: [{ binding: 'DB', database_name: 'mndex', database_id: 'db-id', migrations_dir: '/repo/migrations' }],
      kv_namespaces: [{ binding: 'OAUTH_KV', id: 'kv-id' }],
      durable_objects: { bindings: [{ name: 'INGEST_RUNNER', class_name: 'IngestRunner' }] },
      exports: { IngestRunner: { type: 'durable-object', storage: 'sqlite' } },
      limits: { cpu_ms: 300000 },
      triggers: { crons: ['0 * * * *'] },
      vars: { SOURCE_REQUEST_DELAY_MS: '1000', SOURCE_USER_AGENT: 'MNdex/0.1 (+owner)', PRO_PAYMENT_LINK: '', BUSINESS_PAYMENT_LINK: '' },
      workers_dev: true,
      preview_urls: false,
      observability: {
        enabled: true,
        head_sampling_rate: 0.5,
        logs: { enabled: true, head_sampling_rate: 0.5, persist: false, invocation_logs: true },
        traces: { enabled: false },
      },
    });
  });

  it('takes the Cron Trigger from CRON_SCHEDULE', () => {
    expect(buildConfig({ ...ENV, CRON_SCHEDULE: ' 0 9 * * * ' }).triggers).toEqual({ crons: ['0 9 * * *'] });
  });

  it('refuses an empty CRON_SCHEDULE', () => {
    expect(() => buildConfig({ ...ENV, CRON_SCHEDULE: ' ' })).toThrow('empty in the MNdex 1Password item: CRON_SCHEDULE');
  });

  it('adds a custom domain route when set', () => {
    expect(buildConfig({ ...ENV, CUSTOM_DOMAIN: ' mndex.example ' }).routes).toEqual([{ pattern: 'mndex.example', custom_domain: true }]);
  });

  it('refuses an unresolved 1Password reference', () => {
    expect(() => buildConfig({ ...ENV, D1_DATABASE_ID: 'op://MNdex/MNdex/D1_DATABASE_ID' })).toThrow(/unresolved op:\/\//);
  });

  it('names every empty setting', () => {
    expect(() => buildConfig({ ...ENV, WORKER_NAME: ' ', D1_DATABASE_ID: undefined })).toThrow(
      'empty in the MNdex 1Password item: WORKER_NAME, D1_DATABASE_ID',
    );
    expect(CLOUDFLARE_SETTINGS).toEqual(Object.keys(ENV));
  });

  it('refuses a flag that is not true or false', () => {
    expect(() => buildConfig({ ...ENV, WORKERS_DEV: 'yes' })).toThrow('WORKERS_DEV must be true or false, got "yes"');
  });

  it('refuses a request delay that is not whole milliseconds', () => {
    expect(() => buildConfig({ ...ENV, SOURCE_REQUEST_DELAY_MS: '1.5s' })).toThrow(
      'SOURCE_REQUEST_DELAY_MS must be a whole number of milliseconds, got "1.5s"',
    );
  });

  it('passes the Payment Links as vars and refuses one that is not https', () => {
    const config = buildConfig({
      ...ENV,
      PRO_PAYMENT_LINK: ' https://buy.stripe.com/pro ',
      BUSINESS_PAYMENT_LINK: 'https://buy.stripe.com/biz',
    });
    expect(config.vars).toMatchObject({
      PRO_PAYMENT_LINK: 'https://buy.stripe.com/pro',
      BUSINESS_PAYMENT_LINK: 'https://buy.stripe.com/biz',
    });
    expect(() => buildConfig({ ...ENV, PRO_PAYMENT_LINK: 'http://buy.stripe.com/pro' })).toThrow(
      'PRO_PAYMENT_LINK must be empty or an https:// URL, got "http://buy.stripe.com/pro"',
    );
  });

  it('binds EMAIL and passes EMAIL_FROM only when EMAIL_FROM is set', () => {
    for (const off of [{}, { EMAIL_FROM: '' }, { EMAIL_FROM: '  ' }]) {
      const config = buildConfig({ ...ENV, ...off });
      expect(config.send_email).toBeUndefined();
      expect(config.vars).not.toHaveProperty('EMAIL_FROM');
    }
    const config = buildConfig({ ...ENV, EMAIL_FROM: ' alerts@mndex.example ' });
    expect(config.send_email).toEqual([{ name: 'EMAIL' }]);
    expect(config.vars).toMatchObject({ EMAIL_FROM: 'alerts@mndex.example' });
    expect(CLOUDFLARE_SETTINGS).not.toContain('EMAIL_FROM');
  });

  it('refuses a sampling rate outside 0 to 1', () => {
    expect(() => buildConfig({ ...ENV, OBSERVABILITY_HEAD_SAMPLING_RATE: '2' })).toThrow(
      'OBSERVABILITY_HEAD_SAMPLING_RATE must be a number from 0 to 1, got "2"',
    );
  });
});

describe('childEnv', () => {
  it('passes only what wrangler needs, and no empty value', () => {
    expect(childEnv({ PATH: '/bin', CLOUDFLARE_API_TOKEN: '', CLOUDFLARE_ACCOUNT_ID: 'acct', D1_DATABASE_ID: 'db-id' })).toEqual({
      PATH: '/bin',
      CLOUDFLARE_ACCOUNT_ID: 'acct',
    });
  });
});

describe('workerSecrets', () => {
  it('passes each filled secret as is and leaves out empty ones', () => {
    expect(WORKER_SECRETS).toEqual(['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET']);
    expect(workerSecrets({ STRIPE_SECRET_KEY: 'sk_test_1', STRIPE_WEBHOOK_SECRET: ' ', PATH: '/bin' })).toEqual({
      STRIPE_SECRET_KEY: 'sk_test_1',
    });
    expect(workerSecrets({})).toEqual({});
  });

  it('never puts a secret in the Worker vars', () => {
    const vars = buildConfig({ ...ENV, STRIPE_SECRET_KEY: 'sk_test_1', STRIPE_WEBHOOK_SECRET: 'whsec_1' }).vars;
    expect(Object.keys(vars as object)).not.toEqual(expect.arrayContaining(['STRIPE_SECRET_KEY']));
    expect(Object.keys(vars as object)).not.toEqual(expect.arrayContaining(['STRIPE_WEBHOOK_SECRET']));
  });
});

describe('migrationsArgs', () => {
  it('applies the DB migrations to the remote database through the built config', () => {
    expect(migrationsArgs('/repo/.wrangler/app.wrangler.json')).toEqual([
      'exec',
      'wrangler',
      'd1',
      'migrations',
      'apply',
      'DB',
      '--remote',
      '--config',
      '/repo/.wrangler/app.wrangler.json',
    ]);
  });
});

describe('deployArgs', () => {
  it('adds the secrets file only when there is one', () => {
    expect(deployArgs('/c.json', '/s.json')).toEqual(['exec', 'wrangler', 'deploy', '--config', '/c.json', '--secrets-file', '/s.json']);
    expect(deployArgs('/c.json')).toEqual(['exec', 'wrangler', 'deploy', '--config', '/c.json']);
  });
});

describe('devConfig', () => {
  it('lets worker:dev run the ingest object without a jurisdiction, which workerd refuses, and keeps the US for deploys', () => {
    const built = buildConfig(ENV, '/repo') as { vars: Record<string, string> };
    const config = devConfig(built);
    expect(config.vars.INGEST_JURISDICTION).toBe('none');
    expect(built.vars).not.toHaveProperty('INGEST_JURISDICTION');
    expect({ ...config, vars: built.vars }).toEqual(built);
  });
});

describe('prodDataConfig', () => {
  it('points the D1 binding at production, keeps everything else, and leaves the input untouched', () => {
    type Shape = { d1_databases: Record<string, unknown>[]; kv_namespaces: unknown };
    const built = buildConfig(ENV, '/repo') as Shape;
    const config = prodDataConfig(built) as Shape;
    expect(config.d1_databases).toEqual([{ ...built.d1_databases[0], remote: true }]);
    expect(built.d1_databases[0]).not.toHaveProperty('remote');
    expect(config.kv_namespaces).toEqual(built.kv_namespaces);
  });

  it('drops the Cron Trigger and the ingest runner binding and switches the ingest off, so local code never loads sources into production', () => {
    const built = buildConfig(ENV, '/repo') as { triggers?: unknown; vars: Record<string, string> };
    const config = prodDataConfig(built) as { triggers?: unknown; vars: Record<string, string> };
    expect(built.triggers).toEqual({ crons: ['0 * * * *'] });
    expect(config).not.toHaveProperty('triggers');
    expect(built).toHaveProperty('durable_objects', INGEST_RUNNER.durable_objects);
    expect(config).not.toHaveProperty('durable_objects');
    expect(config).toHaveProperty('exports', INGEST_RUNNER.exports);
    expect(config.vars.MNDEX_INGEST).toBe('off');
    expect(built.vars).not.toHaveProperty('MNDEX_INGEST');
    expect(PROD_DATA_WARNING).toMatch(/MNDEX_INGEST=off/);
  });

  it('turns email off, so a local run never mails customers', () => {
    const built = buildConfig({ ...ENV, EMAIL_FROM: 'alerts@example.com' }, '/repo');
    const config = prodDataConfig(built) as { vars: Record<string, string> };
    expect(config).not.toHaveProperty('send_email');
    expect(config.vars).not.toHaveProperty('EMAIL_FROM');
    expect(config.vars.SOURCE_USER_AGENT).toBe('MNdex/0.1 (+owner)');
  });
});

describe('prodDataArgs', () => {
  it('runs wrangler dev on loopback', () => {
    const args = prodDataArgs('/c.json');
    expect(args).toEqual(['exec', 'wrangler', 'dev', '--config', '/c.json', '--ip', '127.0.0.1', '--port', String(PROD_DATA_PORT)]);
    expect(args).not.toContain('--remote');
    expect(PROD_DATA_WARNING).toMatch(/PRODUCTION database/);
  });
});

describe('devMigrationsArgs', () => {
  it('applies the DB migrations to the local database of worker:dev, never the remote one', () => {
    const args = devMigrationsArgs('/repo/.wrangler/app.wrangler.json');
    expect(args).toEqual([
      'exec',
      'wrangler',
      'd1',
      'migrations',
      'apply',
      'DB',
      '--local',
      '--config',
      '/repo/.wrangler/app.wrangler.json',
    ]);
    expect(args).not.toContain('--remote');
  });
});
