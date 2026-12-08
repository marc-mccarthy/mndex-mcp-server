import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildRows,
  HEADERS,
  parseCaptures,
  parseCatalog,
  parseManual,
  parseRegisteredTools,
  parseRegistry,
  readRepo,
  renderHtml,
} from '../scripts/tracker/build.mjs';

const CATALOG = `# Endpoint Catalog

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET | \`https://ignored.example/before-any-source\` | \`open\` | docs | not built |

## Sources

### open-parcels

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET, POST | \`https://gis.example/arcgis/rest/services/Parcels/FeatureServer/0/query?where=1%3D1\` | \`open\` | docs, sample | \`mndex_parcel\` |
| GET | \`https://gis.example/data.zip\` | \`open\` | docs | not built |

### dli-licenses

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| GET | \`https://dli.example/export.zip\` | \`paid\` | har | \`mndex_missing\` |
`;

const QUERY = 'https://gis.example/arcgis/rest/services/Parcels/FeatureServer/0/query';

describe('parseCatalog', () => {
  it('reads one row per method and path, keyed under its source, query dropped', () => {
    const rows = parseCatalog(CATALOG);
    expect(rows.map((row) => [row.key, row.source, row.cls, row.tools])).toEqual([
      [`GET ${QUERY}`, 'open-parcels', 'open', ['mndex_parcel']],
      [`POST ${QUERY}`, 'open-parcels', 'open', ['mndex_parcel']],
      ['GET https://gis.example/data.zip', 'open-parcels', 'open', []],
      ['GET https://dli.example/export.zip', 'dli-licenses', 'paid', ['mndex_missing']],
    ]);
  });

  it('reads QUERY rows and skips unknown methods', () => {
    const catalog = `### connex

| Method | Path | Class | Evidence | Tool |
| ------ | ---- | ----- | -------- | ---- |
| QUERY | \`https://connex.example/api/list\` | \`unclear\` | capture | not built |
| BREW | \`https://connex.example/api/coffee\` | \`unclear\` | capture | not built |
`;
    expect(parseCatalog(catalog).map((row) => row.key)).toEqual(['QUERY https://connex.example/api/list']);
  });
});

describe('parseRegistry', () => {
  it('maps each entry id to its status', () => {
    const yaml =
      '- id: open-parcels\n  name: Open Parcels\n  status: verified\n- id: dli-licenses\n  status: needs-human\n- id: no-status\n';
    expect([...parseRegistry(yaml)]).toEqual([
      ['open-parcels', 'verified'],
      ['dli-licenses', 'needs-human'],
    ]);
  });
});

describe('parseRegisteredTools', () => {
  it('finds every mndex_ tool name passed to registerTool', () => {
    expect([...parseRegisteredTools("server.registerTool(\n  'mndex_status', {}); server.registerTool('other', {});")]).toEqual([
      'mndex_status',
    ]);
  });
});

describe('parseCaptures', () => {
  it('marks endpoints seen on the network apart from script-only finds', () => {
    const json = JSON.stringify({
      endpoints: [
        { method: 'GET', url: QUERY, foundIn: ['network', 'script'] },
        { method: 'UNKNOWN', url: 'https://gis.example/api/x', foundIn: ['script'] },
      ],
    });
    expect([...parseCaptures(json)]).toEqual([
      [`GET ${QUERY}`, 'network'],
      ['UNKNOWN https://gis.example/api/x', 'script'],
    ]);
  });
});

describe('parseManual', () => {
  const keys = new Set([`GET ${QUERY}`]);

  it('accepts known rows and fields', () => {
    expect(parseManual(JSON.stringify({ [`GET ${QUERY}`]: { tests: true, note: 'n' } }), keys)).toEqual({
      [`GET ${QUERY}`]: { tests: true, note: 'n' },
    });
  });

  it('refuses a row the catalog does not have', () => {
    expect(() => parseManual('{"GET https://x.example/a": {}}', keys)).toThrow('"GET https://x.example/a" is not a catalog row');
  });

  it('refuses an unknown field', () => {
    expect(() => parseManual(JSON.stringify({ [`GET ${QUERY}`]: { mock: true } }), keys)).toThrow('has unknown field "mock"');
  });
});

function state() {
  return {
    catalog: parseCatalog(CATALOG),
    captures: new Map([
      [
        'open-parcels',
        new Map<string, 'network' | 'script'>([
          [`GET ${QUERY}`, 'network'],
          ['UNKNOWN https://gis.example/data.zip', 'script'],
        ]),
      ],
    ]),
    samples: new Set(['open-parcels']),
    fixtures: new Set(['open-parcels']),
    sourceDocs: new Set<string>(),
    registry: new Map([
      ['open-parcels', 'verified'],
      ['dli-licenses', 'needs-human'],
    ]),
    schema: 'open-parcels maps to parcels',
    tools: new Set(['mndex_parcel']),
    manual: { [`GET ${QUERY}`]: { ingest: true, tests: true, deployed: '0.2.0', verifiedLive: '2026-12-06', note: 'checked' } },
  };
}

describe('buildRows', () => {
  it('derives each step from the repo and the manual ticks', () => {
    const [get, post, zip, dli] = buildRows(state());
    expect(get).toMatchObject({
      captured: 'network',
      sample: true,
      fixture: true,
      sourceDoc: false,
      registryStatus: 'verified',
      schemaMapped: true,
    });
    expect(get.own.verifiedLive).toBe('2026-12-06');
    expect(post.captured).toBeUndefined();
    expect(zip.captured).toBe('script');
    expect(dli).toMatchObject({
      captured: undefined,
      sample: false,
      registryStatus: 'needs-human',
      schemaMapped: false,
      missingTools: ['mndex_missing'],
    });
  });
});

describe('renderHtml', () => {
  const html = renderHtml(buildRows(state()), '2026-12-06T00:00:00.000Z');

  it('has one header per column and one section per source', () => {
    for (const header of HEADERS) expect(html).toContain(`<th>${header}</th>`);
    expect(html).toContain('<th colspan="15">open-parcels</th>');
    expect(html).toContain('<th colspan="15">dli-licenses</th>');
    expect(html).toContain('1 of 4 rows verified live');
  });

  it('colors steps the same for every method, with no write color', () => {
    expect(html).not.toMatch(/todo-change|todo-get|tr class="(get|change)"/);
    const postRow = html.slice(
      html.indexOf(`<code>POST ${QUERY}</code>`),
      html.indexOf('</tr>', html.indexOf(`<code>POST ${QUERY}</code>`)),
    );
    expect(postRow).toContain('class="todo"');
  });

  it('shows each cell state', () => {
    expect(html).toContain('class="ok" title="">network');
    expect(html).toContain('class="warn" title="found in page code, never seen on the network">script only');
    expect(html).toContain('class="warn" title="">needs-human');
    expect(html).toContain('class="bad" title="named in the catalog but not registered anywhere in src/: mndex_missing">missing');
    expect(html).toContain('class="ok" title="">0.2.0');
    expect(html).toContain('class="plain" title="">checked');
  });

  it('escapes catalog text', () => {
    const [row] = buildRows(state());
    expect(renderHtml([{ ...row, source: '<b>&"' }], 'now')).toContain('&lt;b&gt;&amp;&quot;');
  });
});

describe('readRepo', () => {
  let root: string;
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function write(path: string, text: string) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  }

  it('reads every input the tracker uses', () => {
    root = mkdtempSync(join(tmpdir(), 'mndex-tracker-'));
    write('docs/endpoint-catalog.md', CATALOG);
    write('docs/endpoint-status.json', JSON.stringify({ [`GET ${QUERY}`]: { tests: true } }));
    write('captures/open-parcels/endpoints.json', JSON.stringify({ endpoints: [{ method: 'GET', url: QUERY, foundIn: ['network'] }] }));
    write('captures/empty/.keep', '');
    write('samples/open-parcels/one.json', '{}');
    mkdirSync(join(root, 'samples/dli-licenses'));
    write('fixtures/open-parcels.json', '{}');
    write('docs/sources/open-parcels.md', '# Open Parcels');
    write('sources/registry.yaml', '- id: open-parcels\n  status: verified\n');
    write('docs/schema/normalized.md', 'open-parcels');
    write('src/server.ts', "registerTool('mndex_parcel'");
    write('src/tools/person.ts', "server.registerTool('mndex_person_records', {});");
    write('src/tools/notes.md', "registerTool('mndex_ignored'");
    const repo = readRepo(root);
    expect(repo.catalog).toHaveLength(4);
    expect([...repo.captures.keys()]).toEqual(['open-parcels']);
    expect([...repo.samples]).toEqual(['open-parcels']);
    expect([...repo.fixtures]).toEqual(['open-parcels']);
    expect([...repo.sourceDocs]).toEqual(['open-parcels']);
    expect(repo.registry.get('open-parcels')).toBe('verified');
    expect(repo.schema).toBe('open-parcels');
    expect([...repo.tools].sort()).toEqual(['mndex_parcel', 'mndex_person_records']);
    expect(repo.manual).toEqual({ [`GET ${QUERY}`]: { tests: true } });
  });

  it('treats every optional input as empty when missing', () => {
    root = mkdtempSync(join(tmpdir(), 'mndex-tracker-'));
    write('docs/endpoint-catalog.md', CATALOG);
    write('src/server.ts', '');
    const repo = readRepo(root);
    expect(repo.captures.size + repo.samples.size + repo.fixtures.size + repo.sourceDocs.size + repo.registry.size).toBe(0);
    expect(repo.schema).toBe('');
    expect(repo.manual).toEqual({});
  });
});
