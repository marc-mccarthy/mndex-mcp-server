import { KEY_PATH_PREFIX } from '../billing/metering.js';
import { PLANS, type Plan } from '../billing/plans.js';
import type { Env } from '../env.js';
import { SOURCE_INFO } from '../tools/sources.js';
import { escapeHtml, htmlPage } from './html.js';

const dollars = (cents: number) => (cents === 0 ? '$0' : `$${cents / 100} a month`);
const count = (n: number) => n.toLocaleString('en-US');

function paymentLink(env: Env, plan: Plan): string {
  if (plan.id === 'pro') return env.PRO_PAYMENT_LINK;
  if (plan.id === 'business') return env.BUSINESS_PAYMENT_LINK;
  return '';
}

// customerId ties the checkout to an existing account, so its plan changes and its key stays.
function checkoutCell(env: Env, plan: Plan, customerId: number | null): string {
  if (plan.id === 'free') return '<a href="/signup">Get a free key</a>';
  const link = paymentLink(env, plan);
  if (!link) return 'Checkout opens soon';
  const url = new URL(link);
  if (customerId !== null) url.searchParams.set('client_reference_id', String(customerId));
  return `<a href="${escapeHtml(url.href)}">Subscribe</a>`;
}

export function plansTable(env: Env, customerId: number | null): string {
  const rows = Object.values(PLANS).map(
    (plan) =>
      `<tr><td>${escapeHtml(plan.name)}</td><td>${dollars(plan.priceCentsPerMonth)}</td><td>${count(plan.callsPerDay)}</td>` +
      `<td>${count(plan.watchItems)}</td><td>${plan.apiKeys}</td><td>${checkoutCell(env, plan, customerId)}</td></tr>`,
  );
  return `<table>
<tr><th>Plan</th><th>Price</th><th>Tool calls a day</th><th>Watch items</th><th>API keys</th><th></th></tr>
${rows.join('\n')}
</table>`;
}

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
  const keyed = `${new URL(KEY_PATH_PREFIX, url).href}<your key>`;
  const desktop = JSON.stringify({ mcpServers: { mndex: { command: 'npx', args: ['mcp-remote', keyed] } } }, null, 2);
  return `<h2>Connect</h2>
<p>Without a key, <code>${escapeHtml(mcp)}</code> works on the Free limits.</p>
<ul>
<li>claude.ai and Claude Desktop: Settings → Connectors → Add custom connector, with the URL <code>${escapeHtml(keyed)}</code>.</li>
<li>Claude Code: <code>claude mcp add --transport http mndex ${escapeHtml(mcp)} --header "Authorization: Bearer &lt;your key&gt;"</code></li>
<li>Claude Desktop config file (<code>claude_desktop_config.json</code>):
<pre>${escapeHtml(desktop)}</pre></li>
<li>Any other MCP client: Streamable HTTP at <code>${escapeHtml(mcp)}</code> with <code>Authorization: Bearer &lt;your key&gt;</code>.</li>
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
<p>Already have a Free key? Use the Subscribe links on the page your key was shown on, so the plan goes onto that
key. The links here start a new account and show its key after checkout.</p>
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
<li>daily tool call counts, per account or per hashed IP address for calls without a key.</li>
</ul>
<p>Your conversations with your AI assistant never reach MNdex. It sees only the tool calls the assistant makes and
their inputs.</p>
<p><a href="/">Home</a> · <a href="/terms">Terms</a></p>`,
  );
}
