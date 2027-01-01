import { KEY_PATH_PREFIX } from '../billing/metering.js';
import { OAUTH_MCP_PATH } from '../billing/oauth.js';
import { PLANS, type Plan, type PlanId } from '../billing/plans.js';
import type { Env } from '../env.js';
import { SOURCE_INFO } from '../tools/sources.js';
import { escapeHtml, htmlPage } from './html.js';

const dollars = (cents: number) => (cents === 0 ? '$0' : `$${cents / 100} a month`);
const count = (n: number) => n.toLocaleString('en-US');

function paymentLink(env: Env, planId: Exclude<PlanId, 'free'>): string {
  return planId === 'pro' ? env.PRO_PAYMENT_LINK : env.BUSINESS_PAYMENT_LINK;
}

// upgradeToken ties the checkout to an existing Free account, so its plan changes and its key stays.
function checkoutCell(env: Env, plan: Plan, upgradeToken: string | null): string {
  if (plan.id === 'free') return '<a href="/signup">Get a free key</a>';
  const link = paymentLink(env, plan.id);
  if (!link) return 'Checkout opens soon';
  const url = new URL(link);
  if (upgradeToken !== null) url.searchParams.set('client_reference_id', upgradeToken);
  return `<a href="${escapeHtml(url.href)}">Subscribe</a>`;
}

// Only for anonymous visitors and Free customers: a paid customer who checks out again pays twice (see /billing).
export function plansTable(env: Env, upgradeToken: string | null): string {
  const rows = Object.values(PLANS).map(
    (plan) =>
      `<tr><td>${escapeHtml(plan.name)}</td><td>${dollars(plan.priceCentsPerMonth)}</td><td>${count(plan.callsPerDay)}</td>` +
      `<td>${count(plan.watchItems)}</td><td>${plan.apiKeys}</td><td>${checkoutCell(env, plan, upgradeToken)}</td></tr>`,
  );
  return `<table>
<tr><th>Plan</th><th>Price</th><th>Tool calls a day</th><th>Watch items</th><th>API keys</th><th></th></tr>
${rows.join('\n')}
</table>`;
}

// The key goes in a POST body, never a URL, so it stays out of logs, history and Referer headers.
export const BILLING_FORM = `<form method="post" action="/billing">
<label>API key <input type="password" name="key" required autocomplete="off"></label>
<button type="submit">Manage my plan</button>
</form>
<p>A paid key opens Stripe's billing portal, where you change or cancel your plan. A Free key gets Subscribe links
that put the paid plan on that key.</p>`;

async function sourcesList(db: D1Database): Promise<string> {
  const { results } = await db
    .prepare('SELECT source_id, last_success_at FROM ingest_state')
    .all<{ source_id: string; last_success_at: string | null }>();
  const asOf = new Map(results.map((row) => [row.source_id, row.last_success_at]));
  const items = Object.entries(SOURCE_INFO)
    .sort(([, a], [, b]) => a.name.localeCompare(b.name))
    .map(([id, info]) => {
      const date = asOf.get(id);
      const when = date ? `as of ${escapeHtml(date.slice(0, 10))}` : 'not loaded yet';
      return `<li><a href="${escapeHtml(info.url)}">${escapeHtml(info.name)}</a>, ${when}</li>`;
    });
  return `<ul>\n${items.join('\n')}\n</ul>`;
}

function connectSection(url: URL): string {
  const mcp = new URL('/mcp', url).href;
  const signIn = new URL(OAUTH_MCP_PATH, url).href;
  const keyed = `${new URL(KEY_PATH_PREFIX, url).href}<your key>`;
  const desktop = JSON.stringify({ mcpServers: { mndex: { command: 'npx', args: ['mcp-remote', keyed] } } }, null, 2);
  return `<h2>Connect</h2>
<p>Without a key, <code>${escapeHtml(mcp)}</code> works on the Free limits.</p>
<ul>
<li>claude.ai and Claude Desktop: Settings → Connectors → Add custom connector, with the URL <code>${escapeHtml(signIn)}</code>,
then sign in with your MNdex API key.</li>
<li>Claude Code: <code>claude mcp add --scope user --transport http mndex ${escapeHtml(mcp)} --header "Authorization: Bearer &lt;your key&gt;"</code>
(a user-global install: it works in every folder)</li>
<li>Claude Desktop config file (<code>claude_desktop_config.json</code>):
<pre>${escapeHtml(desktop)}</pre></li>
<li>A client that cannot sign in: the connector URL <code>${escapeHtml(keyed)}</code>, or Streamable HTTP at
<code>${escapeHtml(mcp)}</code> with <code>Authorization: Bearer &lt;your key&gt;</code>.</li>
</ul>`;
}

export async function homePage(url: URL, env: Env): Promise<Response> {
  return htmlPage(
    200,
    'Minnesota public records for your AI assistant',
    `<p>MNdex is an MCP server over Minnesota public records: open bids, contractor licenses and their changes, building
permits, parcels and inspections. Ask your AI assistant who holds a license, what bids opened this week, or what
permits a property has, and get answers with their source and as-of date.</p>
<p>Pro and Business add watchlists: alerts when a watched license lapses or changes, a contractor pulls a permit, a
parcel sells, or a new bid or permit matches a saved search.</p>
<h2>Plans</h2>
${plansTable(env, null)}
<p>The Subscribe links here start a new account and show its key after checkout.</p>
<h2>Already have a key?</h2>
${BILLING_FORM}
${connectSection(url)}
<h2>Data sources</h2>
<p>Every answer names its source and links to it. Data is updated on each source's own schedule.</p>
${await sourcesList(env.DB)}
<p><a href="/terms">Terms</a> · <a href="/privacy">Privacy</a></p>`,
  );
}

export function termsPage(): Response {
  return htmlPage(
    200,
    'Terms',
    `<ul>
<li>MNdex republishes public records as is, from the public sources named in each answer. It is not an official
record. Records can be late, incomplete or wrong; check the source before you rely on one.</li>
<li>MNdex is not a consumer reporting agency, and its data is not a consumer report. You may not use it to decide
anyone's eligibility for employment, housing, credit or insurance, or for any other purpose the Fair Credit
Reporting Act covers.</li>
<li>A match on a person's or business's name is a possible match only. Two records are the same person or business
only when the source gives a shared identifier, such as a license number or parcel number.</li>
<li>Each source's own license, terms and attribution apply to its records.</li>
<li>Paid plans renew monthly through Stripe until you cancel. Daily limits reset at midnight UTC.</li>
<li>Keep your API key secret; calls made with it count toward your plan.</li>
</ul>
<p><a href="/">Home</a> · <a href="/privacy">Privacy</a></p>`,
  );
}

export function privacyPage(): Response {
  return htmlPage(
    200,
    'Privacy',
    `<p>MNdex stores only what it needs to run your account:</p>
<ul>
<li>your email address,</li>
<li>your Stripe customer and subscription ids, if you pay (Stripe holds your payment details, never MNdex),</li>
<li>a SHA-256 hash of each API key (never the key itself),</li>
<li>your watch items and your alert webhook URL and its signing secret,</li>
<li>your alert email address, only if you set one, used only to send you alert digests,</li>
<li>if you sign in from an app through OAuth (such as claude.ai), a grant in Cloudflare KV: your account id, the app's id
and the name it registered, the scope, when you signed in, and hashes of its tokens (never the tokens themselves). It
is kept until it expires (after 30 days unused, or a year after sign-in) or is revoked,</li>
<li>daily tool call counts per account; for calls without a key and for signups, daily counts under
an unsalted one-way (SHA-256) hash of your IP address (of its /64 network for IPv6). Anyone holding the hash could
find the address by trying every address, so treat it as the address itself. Counts are deleted after 2 days.</li>
</ul>
<p>Your conversations with your AI assistant never reach MNdex. It sees only the tool calls the assistant makes and
their inputs.</p>
<p><a href="/">Home</a> · <a href="/terms">Terms</a></p>`,
  );
}
