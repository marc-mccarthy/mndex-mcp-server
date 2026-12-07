import { describe, expect, it } from 'vitest';
import { escapeHtml, htmlPage } from '../src/pages/html.js';

describe('html', () => {
  it('escapes the characters that matter in text and attributes', () => {
    expect(escapeHtml(`<a href="x">Tom & Jerry's</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/a&gt;');
  });

  it('wraps a body in a page with an escaped title, status and extra headers', async () => {
    const response = htmlPage(404, 'Not <here>', '<p>body</p>', { 'Cache-Control': 'no-store' });
    expect(response.status).toBe(404);
    expect(response.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const html = await response.text();
    expect(html).toContain('<title>Not &lt;here&gt; · MNdex</title>');
    expect(html).toContain('<h1>Not &lt;here&gt;</h1>\n<p>body</p>');
  });

  it('adds no extra headers by default', () => {
    expect(htmlPage(200, 'Hi', '').headers.get('Cache-Control')).toBeNull();
  });

  it('forbids framing on every page, whatever headers the caller adds', () => {
    for (const response of [htmlPage(200, 'Hi', ''), htmlPage(200, 'Hi', '', { 'X-Frame-Options': 'SAMEORIGIN' })]) {
      expect(response.headers.get('Content-Security-Policy')).toBe("frame-ancestors 'none'");
      expect(response.headers.get('X-Frame-Options')).toBe('DENY');
    }
  });
});
