// Chrome resource types that are page furniture, never data. Scripts are not recorded as endpoints; their text is mined instead.
const ASSET_TYPES = new Set([
  'Image',
  'Media',
  'Font',
  'Stylesheet',
  'Script',
  'Manifest',
  'TextTrack',
  'Prefetch',
  'Ping',
  'CSPViolationReport',
]);
const API_HINT =
  /\/(api|apis|rest|services|arcgis|odata|graphql|resource|resources|query|search|v\d+)(\/|$|\?)|\.(json|geojson|xml|csv)(\?|$)|[?&](f|format|outFields|where|\$where|\$limit)=/i;
const ABSOLUTE = /https?:\/\/[A-Za-z0-9.-]+(?::\d+)?(?:\/[^\s"'`<>\\)]*)?/g;
const RELATIVE = /(["'`])(\/(?:api|apis|rest|services|arcgis|odata|graphql)\/[^"'`\s\\]*)\1/gi;
const HAS_PLACEHOLDER = /\$\{|\{\{/;

const ASSET_PATH = /\.(png|jpe?g|gif|webp|svg|ico|css|woff2?|ttf|otf|eot|js|mjs|map|mp4|webm|mp3)\)?$/i;
const PLAYWRIGHT_LINE = /^\d+\. \[([A-Z]+)\] (\S+) => \[(\d+)\]/;

export function isRecorded(resourceType, url) {
  return !ASSET_TYPES.has(resourceType) && !ASSET_PATH.test(new URL(url).pathname);
}

// Reads `playwright-cli requests` output, one `N. [METHOD] url => [status]` per line; it names no resource type, so assets go by extension.
export function parsePlaywrightRequests(text, pageUrl) {
  const sightings = [];
  for (const line of text.split('\n')) {
    const match = PLAYWRIGHT_LINE.exec(line.trim());
    if (match === null || !/^https?:/.test(match[2])) continue;
    if (!isRecorded('Other', match[2])) continue;
    sightings.push({ ...describe(match[1], match[2]), foundIn: ['network'], pages: [pageUrl], status: Number(match[3]) });
  }
  return sightings;
}

// An endpoint is its method, origin and path; query values change per call, so only the parameter names are kept.
export function describe(method, rawUrl) {
  const url = new URL(rawUrl);
  return { method: method.toUpperCase(), url: `${url.origin}${url.pathname}`, query: [...new Set(url.searchParams.keys())].sort() };
}

export function mineScript(text, pageUrl) {
  const found = new Set();
  for (const match of text.matchAll(ABSOLUTE)) {
    if (API_HINT.test(match[0]) && !HAS_PLACEHOLDER.test(match[0])) found.add(match[0]);
  }
  for (const match of text.matchAll(RELATIVE)) {
    if (!HAS_PLACEHOLDER.test(match[2])) found.add(new URL(match[2], pageUrl).href);
  }
  return [...found].map((raw) => describe('UNKNOWN', raw));
}

const keyOf = (endpoint) => `${endpoint.method} ${endpoint.url}`;

// Folds new sightings into what earlier captures of the same source already hold.
export function mergeEndpoints(existing, sightings) {
  const byKey = new Map(existing.map((endpoint) => [keyOf(endpoint), { ...endpoint }]));
  for (const sighting of sightings) {
    const key = keyOf(sighting);
    const known = byKey.get(key);
    if (known === undefined) {
      byKey.set(key, { ...sighting, count: 1 });
      continue;
    }
    known.query = [...new Set([...known.query, ...sighting.query])].sort();
    known.foundIn = [...new Set([...known.foundIn, ...sighting.foundIn])].sort();
    known.pages = [...new Set([...known.pages, ...sighting.pages])].sort();
    known.count += 1;
    if (sighting.status !== undefined) known.status = sighting.status;
    if (sighting.contentType !== undefined) known.contentType = sighting.contentType;
  }
  return [...byKey.values()].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
}

const headerList = (headers = {}) => Object.entries(headers).map(([name, value]) => ({ name, value: String(value) }));

export function toHar(exchanges, pageUrl) {
  return {
    log: {
      version: '1.2',
      creator: { name: 'mndex-capture', version: '1' },
      pages: [
        { id: 'page_1', title: pageUrl, startedDateTime: exchanges[0]?.startedDateTime ?? new Date(0).toISOString(), pageTimings: {} },
      ],
      entries: exchanges.map((exchange) => ({
        pageref: 'page_1',
        startedDateTime: exchange.startedDateTime,
        time: 0,
        request: {
          method: exchange.method,
          url: exchange.url,
          httpVersion: 'HTTP/1.1',
          headers: headerList(exchange.requestHeaders),
          queryString: [...new URL(exchange.url).searchParams].map(([name, value]) => ({ name, value })),
          cookies: [],
          headersSize: -1,
          bodySize: exchange.postData?.length ?? 0,
          ...(exchange.postData === undefined
            ? {}
            : { postData: { mimeType: exchange.requestHeaders?.['Content-Type'] ?? '', text: exchange.postData } }),
        },
        response: {
          status: exchange.status ?? 0,
          statusText: '',
          httpVersion: 'HTTP/1.1',
          headers: headerList(exchange.responseHeaders),
          cookies: [],
          content: {
            size: exchange.body?.length ?? 0,
            mimeType: exchange.contentType ?? '',
            ...(exchange.body === undefined ? {} : { text: exchange.body }),
          },
          redirectURL: '',
          headersSize: -1,
          bodySize: -1,
        },
        cache: {},
        timings: { send: 0, wait: 0, receive: 0 },
      })),
    },
  };
}
