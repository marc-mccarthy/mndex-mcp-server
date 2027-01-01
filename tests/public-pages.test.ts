import { beforeEach, describe, expect, it } from 'vitest';
import type { Env } from '../src/env.js';
import { homePage, plansTable, privacyPage, termsPage } from '../src/pages/public.js';
import { createTestDb } from './d1.js';

let env: Env;
const URL_ = new URL('https://mndex.example/');

beforeEach(() => {
  env = { DB: createTestDb(), PRO_PAYMENT_LINK: '', BUSINESS_PAYMENT_LINK: '' } as Env;
});

describe('home page', () => {
  it('lists every source with its link and as-of date, or says it is not loaded yet', async () => {
    await env.DB.prepare(
      "INSERT INTO ingest_state (source_id, next_due_at, last_success_at) VALUES ('dli-licenses', '2026-12-08T00:00:00Z', '2026-12-07T06:00:00Z')",
    ).run();
    const html = await (await homePage(URL_, env)).text();
    expect(html).toContain(
      '<li><a href="https://www.dli.mn.gov/license-and-registration-lookup">Minnesota DLI license, registration and certificate export</a>, as of 2026-12-07</li>',
    );
    expect(html).toContain('<a href="https://www.blainemn.gov/bids.aspx">City of Blaine bid postings</a>, not loaded yet');
  });

  it('shows how to connect with the URLs of this host', async () => {
    const html = await (await homePage(URL_, env)).text();
    expect(html).toContain('with the URL <code>https://mndex.example/oauth/mcp</code>,\nthen sign in with your MNdex API key.');
    expect(html).toContain('A client that cannot sign in: the connector URL <code>https://mndex.example/mcp/k/&lt;your key&gt;</code>');
    expect(html).toContain('<code>https://mndex.example/mcp</code> with <code>Authorization: Bearer &lt;your key&gt;</code>');
    expect(html).toContain(
      '<li>Claude Code: <code>claude mcp add --scope user --transport http mndex https://mndex.example/mcp --header "Authorization: Bearer &lt;your key&gt;"</code>\n(a user-global install: it works in every folder)</li>',
    );
    expect(html).toContain('&quot;command&quot;: &quot;npx&quot;,');
    expect(html).toMatch(/&quot;mcp-remote&quot;,\s+&quot;https:\/\/mndex\.example\/mcp\/k\/&lt;your key&gt;&quot;\n/);
    expect(html).toContain('<a href="/terms">Terms</a>');
  });

  it('lets a customer open billing by pasting their key into a POST form, never a GET query', async () => {
    const html = await (await homePage(URL_, env)).text();
    expect(html).toContain('<form method="post" action="/billing">');
    expect(html).toContain('<input type="password" name="key" required autocomplete="off">');
  });

  it('shows the plans and says checkout is not open while the Payment Links are empty', async () => {
    const html = await (await homePage(URL_, env)).text();
    expect(html).toContain('<tr><td>Free</td><td>$0</td><td>25</td><td>0</td><td>1</td><td><a href="/signup">Get a free key</a></td></tr>');
    expect(html).toContain(
      '<tr><td>Business</td><td>$99 a month</td><td>20,000</td><td>2,500</td><td>5</td><td>Checkout opens soon</td></tr>',
    );
  });
});

describe('plansTable', () => {
  it("links each paid plan to its Payment Link, with the customer's upgrade token when there is one", () => {
    env.PRO_PAYMENT_LINK = 'https://buy.stripe.com/pro?prefilled_promo_code=X';
    env.BUSINESS_PAYMENT_LINK = 'https://buy.stripe.com/biz';
    expect(plansTable(env, null)).toContain('<a href="https://buy.stripe.com/biz">Subscribe</a>');
    const table = plansTable(env, 'Tok_en-1');
    expect(table).toContain('<a href="https://buy.stripe.com/pro?prefilled_promo_code=X&amp;client_reference_id=Tok_en-1">Subscribe</a>');
    expect(table).toContain('<a href="https://buy.stripe.com/biz?client_reference_id=Tok_en-1">Subscribe</a>');
  });
});

describe('terms and privacy', () => {
  it('state the terms the plan requires', async () => {
    const html = await termsPage().text();
    for (const text of [
      'It is not an official',
      'not a consumer reporting agency',
      'employment, housing, credit or insurance',
      'possible match only',
      "Each source's own license, terms and attribution apply",
    ]) {
      expect(html).toContain(text);
    }
  });

  it('says what is stored and that conversations never reach MNdex', async () => {
    const html = await privacyPage().text();
    for (const text of [
      'your email address',
      'Stripe customer and subscription ids',
      'SHA-256 hash of each API key',
      'watch items',
      'your alert email address, only if you set one, used only to send you alert digests',
      "a grant in Cloudflare KV: your account id, the app's id\nand the name it registered, the scope",
      'hashes of its tokens (never the tokens themselves)',
      'until it expires (after 30 days unused, or a year after sign-in) or is revoked',
      'daily tool call counts',
      'an unsalted one-way (SHA-256) hash of your IP address',
      'deleted after 2 days',
      'conversations with your AI assistant never reach MNdex',
    ]) {
      expect(html).toContain(text);
    }
  });
});
