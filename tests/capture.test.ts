import { expect, describe as group, it } from 'vitest';
import { harName, parseArgs } from '../scripts/capture/capture.mjs';
import { describe, isRecorded, mergeEndpoints, mineScript, parsePlaywrightRequests, toHar } from '../scripts/capture/endpoints.mjs';

const PAGE = 'https://gis.example/search';

group('parseArgs', () => {
  it('takes a source and a URL, with a default settle time', () => {
    expect(parseArgs(['open-parcels', 'https://gis.example/'])).toEqual({
      source: 'open-parcels',
      url: 'https://gis.example/',
      settleMs: 5000,
    });
  });

  it('takes --settle in milliseconds', () => {
    expect(parseArgs(['p', 'https://gis.example/', '--settle', '0'])).toEqual({ source: 'p', url: 'https://gis.example/', settleMs: 0 });
  });

  it('takes a Playwright session instead of a URL', () => {
    expect(parseArgs(['p', '--playwright', 'probe'])).toEqual({ source: 'p', session: 'probe' });
  });

  it.each([
    [[], /^usage: pnpm capture/],
    [['Bad Id', 'https://gis.example/'], /source_id is lowercase/],
    [['p'], 'not an http(s) URL: (missing)'],
    [['p', 'ftp://gis.example/'], 'not an http(s) URL: ftp://gis.example/'],
    [['p', 'https://gis.example/', '--settle'], '--settle takes one whole number of milliseconds'],
    [['p', 'https://gis.example/', '--settle', '-1'], '--settle takes one whole number of milliseconds'],
    [['p', 'https://gis.example/', '--wait', '5'], '--settle takes one whole number of milliseconds'],
    [['p', '--playwright'], /^--playwright takes one session name/],
    [['p', '--playwright', 'a', 'b'], /^--playwright takes one session name/],
  ])('refuses %j', (args, message) => {
    const parsed = parseArgs(args);
    expect('error' in parsed && parsed.error).toMatch(message);
  });
});

group('harName', () => {
  it('names the file after the page and the time', () => {
    expect(harName('https://gis.data.mn.gov/datasets/open-parcels?x=1', new Date('2026-12-06T10:00:00.123Z'))).toBe(
      'gis-data-mn-gov-datasets-open-parcels-2026-12-06T10-00-00-123Z.har',
    );
  });
});

group('isRecorded', () => {
  it('skips page furniture and keeps data requests', () => {
    const url = 'https://gis.example/api/q';
    expect(['XHR', 'Fetch', 'Document', 'Other'].map((type) => isRecorded(type, url))).toEqual([true, true, true, true]);
    expect(['Image', 'Script', 'Stylesheet', 'Font'].map((type) => isRecorded(type, url))).toEqual([false, false, false, false]);
  });

  it('skips assets fetched by script, by their extension', () => {
    expect(isRecorded('Fetch', 'https://cdn.example/icons/card.svg?v=2')).toBe(false);
    expect(isRecorded('Other', 'https://gis.example/favicon.ico')).toBe(false);
    expect(isRecorded('Fetch', 'https://cdn.example/messages.en.json')).toBe(true);
  });
});

group('describe', () => {
  it('keeps method, origin and path, and only the query parameter names', () => {
    expect(describe('post', 'https://gis.example/api/query?where=1&f=json&f=geojson')).toEqual({
      method: 'POST',
      url: 'https://gis.example/api/query',
      query: ['f', 'where'],
    });
  });
});

group('mineScript', () => {
  it('finds API-looking absolute and relative URLs in page code', () => {
    const code = `fetch("https://data.example/resource/abcd-1234.json?$limit=5");
      const tile = "https://cdn.example/logo.png";
      api.get('/api/v2/permits?status=open');
      const tpl = \`https://data.example/api/\${id}\`;
      const rel = '/rest/\${x}';`;
    expect(mineScript(code, PAGE)).toEqual([
      { method: 'UNKNOWN', url: 'https://data.example/resource/abcd-1234.json', query: ['$limit'] },
      { method: 'UNKNOWN', url: 'https://gis.example/api/v2/permits', query: ['status'] },
    ]);
  });
});

group('parsePlaywrightRequests', () => {
  it('reads data requests and skips assets and non-http lines', () => {
    const text = [
      '14. [GET] https://hub.example/status.json?f=json => [200] ',
      '22. [POST] https://hub.example/sharing/rest/oauth2/platformSelf?f=json => [200] ',
      '30. [GET] https://cdn.example/icons.svg => [200] ',
      '60. [GET] https://cdn.example/fonts/a.woff2) => [403] ',
      '31. [GET] data:image/png;base64,AAA => [200] ',
      'not a request line',
    ].join('\n');
    expect(parsePlaywrightRequests(text, PAGE)).toEqual([
      { method: 'GET', url: 'https://hub.example/status.json', query: ['f'], foundIn: ['network'], pages: [PAGE], status: 200 },
      {
        method: 'POST',
        url: 'https://hub.example/sharing/rest/oauth2/platformSelf',
        query: ['f'],
        foundIn: ['network'],
        pages: [PAGE],
        status: 200,
      },
    ]);
  });
});

group('mergeEndpoints', () => {
  const sighting = (extra = {}) => ({
    method: 'GET',
    url: 'https://gis.example/api/q',
    query: ['f'],
    foundIn: ['network'],
    pages: [PAGE],
    ...extra,
  });

  it('adds new endpoints with a count of one, sorted', () => {
    const merged = mergeEndpoints([], [sighting({ url: 'https://gis.example/api/z' }), sighting()]);
    expect(merged.map((e) => [e.url, e.count])).toEqual([
      ['https://gis.example/api/q', 1],
      ['https://gis.example/api/z', 1],
    ]);
  });

  it('folds a repeat into the known endpoint', () => {
    const [known] = mergeEndpoints([], [sighting({ status: 500, contentType: 'text/html' })]);
    const [merged] = mergeEndpoints(
      [known],
      [sighting({ query: ['where'], foundIn: ['script'], pages: ['https://gis.example/b'], status: 200, contentType: 'application/json' })],
    );
    expect(merged).toEqual({
      method: 'GET',
      url: 'https://gis.example/api/q',
      query: ['f', 'where'],
      foundIn: ['network', 'script'],
      pages: ['https://gis.example/b', PAGE],
      count: 2,
      status: 200,
      contentType: 'application/json',
    });
  });

  it('keeps the last status when a repeat has none', () => {
    const [known] = mergeEndpoints([], [sighting({ status: 200 })]);
    expect(mergeEndpoints([known], [sighting()])[0].status).toBe(200);
  });
});

group('toHar', () => {
  it('writes a HAR 1.2 log with request and response detail', () => {
    const har = toHar(
      [
        {
          method: 'POST',
          url: 'https://gis.example/api/q?f=json',
          startedDateTime: '2026-12-06T10:00:00.000Z',
          requestHeaders: { 'Content-Type': 'application/x-www-form-urlencoded' },
          postData: 'where=1',
          status: 200,
          responseHeaders: { 'content-type': 'application/json' },
          contentType: 'application/json',
          body: '{"features":[]}',
        },
        { method: 'GET', url: 'https://gis.example/page', startedDateTime: '2026-12-06T10:00:01.000Z' },
      ],
      PAGE,
    );
    expect(har.log.pages).toEqual([{ id: 'page_1', title: PAGE, startedDateTime: '2026-12-06T10:00:00.000Z', pageTimings: {} }]);
    const [post, get] = har.log.entries as Record<string, Record<string, unknown>>[];
    expect(post.request).toMatchObject({
      method: 'POST',
      queryString: [{ name: 'f', value: 'json' }],
      bodySize: 7,
      postData: { mimeType: 'application/x-www-form-urlencoded', text: 'where=1' },
    });
    expect(post.response).toMatchObject({ status: 200, content: { size: 15, mimeType: 'application/json', text: '{"features":[]}' } });
    expect(get.request).toMatchObject({ headers: [], bodySize: 0 });
    expect(get.request).not.toHaveProperty('postData');
    expect(get.response).toMatchObject({ status: 0, content: { size: 0, mimeType: '' } });
  });

  it('dates an empty log at the epoch', () => {
    expect(toHar([], PAGE).log.pages).toEqual([
      { id: 'page_1', title: PAGE, startedDateTime: '1970-01-01T00:00:00.000Z', pageTimings: {} },
    ]);
  });
});
