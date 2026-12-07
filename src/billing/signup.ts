import type { Env } from '../env.js';
import { htmlPage } from '../pages/html.js';
import { plansTable } from '../pages/public.js';
import { createApiKey, createCustomer, hashApiKey } from './keys.js';
import { countUnderDailyLimit } from './metering.js';
import { PLANS } from './plans.js';
import { keyPage } from './welcome.js';

export const SIGNUPS_PER_IP_PER_DAY = 3;
const MAX_EMAIL_LENGTH = 254;
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

const FORM = `<form method="post" action="/signup">
<label>Email <input type="email" name="email" required maxlength="${MAX_EMAIL_LENGTH}"></label>
<button type="submit">Get a free key</button>
</form>
<p>The Free plan gets every read tool, ${PLANS.free.callsPerDay} calls a day. The key is shown once, on the next page. By signing up you
accept the <a href="/terms">terms</a>; see <a href="/privacy">what is stored</a>.</p>`;

const formPage = (status: number, notice = '') => htmlPage(status, 'Sign up', `${notice}${FORM}`, { 'Cache-Control': 'no-store' });

async function readEmail(request: Request): Promise<string | null> {
  const type = request.headers.get('Content-Type') ?? '';
  if (!type.startsWith('application/x-www-form-urlencoded') && !type.startsWith('multipart/form-data')) return null;
  // A malformed body is the sender's error: answer with the form and a 400, not a 500.
  const form = await request.formData().catch(() => null);
  const email = form?.get('email');
  if (typeof email !== 'string') return null;
  const trimmed = email.trim();
  return trimmed.length <= MAX_EMAIL_LENGTH && EMAIL.test(trimmed) ? trimmed : null;
}

async function createFreeAccount(request: Request, env: Env, url: URL, now: Date): Promise<Response> {
  const email = await readEmail(request);
  if (email === null) return formPage(400, '<p>Enter a valid email address.</p>');
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  if (!(await countUnderDailyLimit(env.DB, `signup:${await hashApiKey(ip)}`, now, SIGNUPS_PER_IP_PER_DAY))) {
    return formPage(429, `<p>Only ${SIGNUPS_PER_IP_PER_DAY} signups a day are allowed from one address. Try again tomorrow.</p>`);
  }
  const customerId = await createCustomer(env.DB, email, now.toISOString());
  const { key } = await createApiKey(env.DB, customerId, now.toISOString());
  return keyPage(key, url, `<h2>Upgrade this key</h2>\n${plansTable(env, customerId)}`);
}

export function handleSignup(request: Request, env: Env, url: URL, now: Date): Promise<Response> | Response {
  if (request.method === 'GET' || request.method === 'HEAD') return formPage(200);
  if (request.method === 'POST') return createFreeAccount(request, env, url, now);
  return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD, POST' } });
}
