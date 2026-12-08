import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import {
  CONTRACTS_PER_RUN,
  CSV_URL,
  cents,
  FIRST_YEAR,
  hiddenFields,
  lettingYears,
  mndotLettings,
  parseAbstract,
  parseGrid,
  SEARCH_URL,
  SOURCE_ID,
  toAward,
  toOpportunity,
} from '../src/ingest/mndot-lettings.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

const FIXTURE: {
  abstractList: { letting_year: string; letting_dates: string[]; rows: string[][] };
  abstractCsv: { content_type: string; body: string };
} = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'mndot-lettings.json'), 'utf8'));
const NOW = '2099-03-20T12:00:00Z';
const NEXT_WEEK = '2099-03-27T12:00:00Z';
const FIELD = 'ctl00$MainContent$';
const CSV_TYPE = FIXTURE.abstractCsv.content_type;

const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function stream(text: string): ReadableStream<Uint8Array<ArrayBuffer>> {
  return new Response(text).body as ReadableStream<Uint8Array<ArrayBuffer>>;
}

// Same markup as the live downlevel page: hidden WebForms state, the year select, then the grid when a search ran.
function page(state: string, years: string[], rows: string[][] | null, total = rows?.length ?? 0): string {
  const hidden = [
    ['__VIEWSTATE', state],
    ['__VIEWSTATEGENERATOR', 'CB5059B5'],
    ['__EVENTVALIDATION', `${state}&amp;ev`],
  ]
    .map(([name, value]) => `<input type="hidden" name="${name}" id="${name}" value="${value}" />`)
    .join('\n');
  const options = years.map((year) => `\t\t<option value="${year}">${year}</option>`).join('\n');
  const select = `<select name="ctl00$MainContent$drpLettingYear" id="MainContent_drpLettingYear" style="font-size: medium">
\t\t<option selected="selected" value="0">--select Year--</option>\n${options}\n\t</select>`;
  if (rows === null) return `${hidden}\n${select}`;
  const cells = rows
    .map(
      ([letting, link, id, sp, district, posted, description]) => `</tr><tr>
\t\t\t<td>${letting}</td><td style="white-space:nowrap;"><a href="${link}" target="_blank">Abstract (CSV)</a></td><td>${id}</td><td>${sp}</td><td>${district}</td><td>${posted}</td><td>${escapeHtml(description)}</td>
\t\t`,
    )
    .join('');
  return `${hidden}\n${select}
<table class="Grid" cellspacing="0" rules="all" border="1" id="MainContent_gvabstractMenu">
\t\t<tr align="left">
\t\t\t<th scope="col">Letting Date</th><th scope="col">View Abstract (CSV)</th><th scope="col">Contract Id</th><th scope="col">S.P Number</th><th scope="col">District</th><th scope="col">Posted Date</th><th scope="col">Job Description</th>
\t\t${cells}</tr><tr>
\t\t\t<td align="left" colspan="9">Total number of record(s) found  = ${total}</td>
\t\t</tr>
</table>`;
}

function csvFor(id: string, bidders: [string, string, string][]): string {
  const lines = [
    '"Letting Date","Job Description","Contract Id","SP Number","District","County"',
    `"02/10/2099","LOCATED ON T.H.998 OVER EXAMPLE CREEK.","${id}","9998-02","Duluth",""`,
    '',
    '"ContractId","SectionDescription","LineNumber","ItemNumber","ItemDescription"',
    `"${id}","0001 -  SP 9998-02","0005","2021501/00010","MOBILIZATION"`,
    '',
    '"Bidder Number","Bidder Name","Bidder Amount"',
    ...bidders.map((bidder) => bidder.map((value) => `"${value}"`).join(',')),
  ];
  return `${lines.join('\r\n')}\r\n`;
}

// The search page answers each step only with the state the previous page gave, as ASP.NET event validation does.
function fakeMndot() {
  const state = {
    years: ['2100', FIXTURE.abstractList.letting_year, '2015'],
    rows: new Map<string, string[][]>([[FIXTURE.abstractList.letting_year, structuredClone(FIXTURE.abstractList.rows)]]),
    csv: new Map<string, { body: string | null; type: string }>([
      ['990001', { body: FIXTURE.abstractCsv.body, type: CSV_TYPE }],
      ['990002', { body: csvFor('990002', [['0000999003', 'Pat Example', '    $88,000.00']]), type: CSV_TYPE }],
    ]),
    pageStatus: 200,
    totalOffset: 0,
    issued: 0,
    requests: [] as string[],
  };
  const respond = (rows: string[][] | null, total?: number) => {
    state.issued += 1;
    return new Response(page(`vs-${state.issued}`, state.years, rows, total), { headers: { 'Set-Cookie': 'TS01=abc; Path=/' } });
  };
  const fetch: SourceFetch = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    if (url.startsWith(CSV_URL)) {
      const id = url.slice(CSV_URL.length);
      state.requests.push(`CSV ${id}`);
      const csv = state.csv.get(id);
      if (csv === undefined) return new Response('not found', { status: 404 });
      return new Response(csv.body, { headers: csv.type === '' ? {} : { 'Content-Type': csv.type } });
    }
    if (url !== SEARCH_URL) throw new Error(`unexpected request ${url}`);
    if (state.pageStatus !== 200) return new Response('error', { status: state.pageStatus });
    if (method === 'GET') {
      state.requests.push('GET');
      return respond(null);
    }
    if (new Headers(init.headers).get('Cookie') !== 'TS01=abc') throw new Error('no session cookie');
    const form = new URLSearchParams(String(init.body));
    if (form.get('__VIEWSTATE') !== `vs-${state.issued}` || form.get('__EVENTVALIDATION') !== `vs-${state.issued}&ev`) {
      throw new Error(`stale state ${form.get('__VIEWSTATE')}`);
    }
    if (form.get(`${FIELD}rdAbstractSearch`) !== '0') throw new Error('not a search by letting date');
    const year = form.get(`${FIELD}drpLettingYear`) ?? '';
    const rows = state.rows.get(year) ?? [];
    const target = form.get('__EVENTTARGET');
    if (target === `${FIELD}drpLettingYear`) {
      state.requests.push(`YEAR ${year}`);
      return respond(null);
    }
    if (form.get(`${FIELD}drpLettingMonth`) !== '0') throw new Error('not all letting dates');
    if (form.get(`${FIELD}btnByLettingYear`) === 'Go!') {
      state.requests.push(`GO ${year}`);
      return respond(rows.length === 0 ? null : rows.slice(0, 1), rows.length);
    }
    if (target === `${FIELD}drpPage` && form.get(`${FIELD}drpPage`) === '20000') {
      state.requests.push(`ALL ${year}`);
      return respond(rows, rows.length + state.totalOffset);
    }
    throw new Error(`unexpected postback ${form}`);
  };
  return Object.assign(state, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, now: string, extra: Partial<IngestContext> = {}): IngestContext {
  return { db, fetch, now, cursor: null, firstLoad: true, budget: { deadline: Date.now() + 60_000, queriesLeft: 900 }, ...extra };
}

async function rows<T = Record<string, unknown>>(db: D1Database, sql: string): Promise<T[]> {
  return (await db.prepare(sql).all<T>()).results;
}

const bidders = (db: D1Database) =>
  rows(db, 'SELECT rank, bidder_name, bidder_name_norm, bidder_ref, bid_cents FROM award_bidders ORDER BY id');
const people = (db: D1Database) =>
  rows(db, 'SELECT name, name_norm, entity_kind, role, record_table, shared_key, source_as_of FROM people_index ORDER BY id');

async function firstLoad() {
  const db = createTestDb();
  const site = fakeMndot();
  const result = await mndotLettings.run(context(db, site.fetch, NOW));
  return { db, site, result };
}

describe('mndot-lettings ingestion', () => {
  it('loads every letting year from 2016, paging a year to all rows, and stores each contract, award and bidder', async () => {
    const { db, site, result } = await firstLoad();
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 4 });
    expect(site.requests).toEqual([
      'GET',
      'GET',
      'YEAR 2100',
      'GO 2100',
      'GET',
      'YEAR 2099',
      'GO 2099',
      'ALL 2099',
      'CSV 990001',
      'CSV 990002',
    ]);
    const opportunity = await db.prepare("SELECT * FROM opportunities WHERE source_record_id = '990001'").first();
    expect(opportunity).toMatchObject({
      source_id: SOURCE_ID,
      fetched_at: NOW,
      source_as_of: '2099-02-15',
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
      agency_id: 'mndot',
      department: 'Metro District',
      title:
        '9999-01 (TH 999=99) In Example County on TH 999 From Sample Road to Test Avenue Grading, Bituminous Surfacing and Lighting 1.25 Miles',
      description: 'LOCATED ON T.H.999 FROM SAMPLE ROAD TO TEST AVENUE IN EXAMPLEVILLE.\nCounty: EXAMPLE',
      solicitation_type: 'bid',
      agency_number: '990001',
      state_project_number: '9999-01',
      status: 'awarded',
      due_at: '2099-01-20',
      detail_url: `${CSV_URL}990001`,
    });
    const award = await db.prepare("SELECT * FROM contract_awards WHERE source_record_id = '990001'").first();
    expect(award).toMatchObject({
      source_as_of: '2099-02-15',
      agency_id: 'mndot',
      contract_number: '990001',
      state_project_number: '9999-01',
      opportunity_source_record_id: '990001',
      awardee_name: 'Example Paving, LLC',
      awardee_name_norm: 'EXAMPLE PAVING',
      awardee_ref: '0000999001',
      award_cents: 9590000,
      awarded_on: null,
      bid_opened_on: '2099-01-20',
    });
    expect(await bidders(db)).toEqual([
      { rank: 1, bidder_name: 'Example Paving, LLC', bidder_name_norm: 'EXAMPLE PAVING', bidder_ref: '0000999001', bid_cents: 9590000 },
      { rank: 2, bidder_name: 'Sample Bridge Company', bidder_name_norm: 'SAMPLE BRIDGE', bidder_ref: '0000999002', bid_cents: 12120000 },
      { rank: 1, bidder_name: 'Pat Example', bidder_name_norm: 'PAT EXAMPLE', bidder_ref: '0000999003', bid_cents: 8800000 },
    ]);
    const awardee = { role: 'awardee', record_table: 'contract_awards' };
    const bidder = { role: 'bidder', record_table: 'award_bidders' };
    const paving = {
      name: 'Example Paving, LLC',
      name_norm: 'EXAMPLE PAVING',
      entity_kind: 'business',
      shared_key: 'mndot-lettings:0000999001',
    };
    const pat = { name: 'Pat Example', name_norm: 'PAT EXAMPLE', entity_kind: 'unknown', shared_key: 'mndot-lettings:0000999003' };
    expect(await people(db)).toEqual([
      { ...paving, source_as_of: '2099-02-15', ...awardee },
      { ...paving, source_as_of: '2099-02-15', ...bidder },
      {
        name: 'Sample Bridge Company',
        name_norm: 'SAMPLE BRIDGE',
        entity_kind: 'business',
        shared_key: 'mndot-lettings:0000999002',
        source_as_of: '2099-02-15',
        ...bidder,
      },
      { ...pat, source_as_of: '2099-03-01', ...awardee },
      { ...pat, source_as_of: '2099-03-01', ...bidder },
    ]);
  });

  it('rereads only last year and on each week and fetches no abstract it already has', async () => {
    const { db, site } = await firstLoad();
    site.years = ['2100', '2099', '2098', '2015'];
    site.requests.length = 0;
    const before = await rows(db, 'SELECT id FROM award_bidders ORDER BY id');
    const result = await mndotLettings.run(context(db, site.fetch, NEXT_WEEK, { firstLoad: false }));
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(site.requests).toEqual([
      'GET',
      'GET',
      'YEAR 2100',
      'GO 2100',
      'GET',
      'YEAR 2099',
      'GO 2099',
      'ALL 2099',
      'GET',
      'YEAR 2098',
      'GO 2098',
    ]);
    expect(await rows(db, 'SELECT id FROM award_bidders ORDER BY id')).toEqual(before);
  });

  it('refetches a reposted abstract and replaces its award, bidders and people', async () => {
    const { db, site } = await firstLoad();
    site.rows.get('2099')?.[1].splice(5, 1, '03/05/2099');
    site.csv.set('990002', {
      body: csvFor('990002', [
        ['0000999004', 'Sample Bridge Company', '    $87,000.00'],
        ['0000999003', 'Pat Example', '    $88,000.00'],
      ]),
      type: CSV_TYPE,
    });
    site.requests.length = 0;
    const result = await mndotLettings.run(context(db, site.fetch, NEXT_WEEK, { firstLoad: false }));
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 1 });
    expect(site.requests.filter((request) => request.startsWith('CSV'))).toEqual(['CSV 990002']);
    expect(
      await db
        .prepare("SELECT awardee_name, award_cents, source_as_of, changed_at FROM contract_awards WHERE source_record_id = '990002'")
        .first(),
    ).toEqual({
      awardee_name: 'Sample Bridge Company',
      award_cents: 8700000,
      source_as_of: '2099-03-05',
      changed_at: NEXT_WEEK,
    });
    expect(await db.prepare("SELECT source_as_of, changed_at FROM opportunities WHERE source_record_id = '990002'").first()).toEqual({
      source_as_of: '2099-03-05',
      changed_at: NOW,
    });
    expect((await bidders(db)).filter((row) => row.bidder_ref !== '0000999001' && row.bidder_ref !== '0000999002')).toEqual([
      { rank: 1, bidder_name: 'Sample Bridge Company', bidder_name_norm: 'SAMPLE BRIDGE', bidder_ref: '0000999004', bid_cents: 8700000 },
      { rank: 2, bidder_name: 'Pat Example', bidder_name_norm: 'PAT EXAMPLE', bidder_ref: '0000999003', bid_cents: 8800000 },
    ]);
    const reposted = (await people(db)).filter((row) => row.source_as_of === '2099-03-05');
    expect(reposted.map((row) => [row.name, row.role])).toEqual([
      ['Sample Bridge Company', 'awardee'],
      ['Sample Bridge Company', 'bidder'],
      ['Pat Example', 'bidder'],
    ]);
    expect(await people(db)).toHaveLength(6);
  });

  it('pauses when the query budget runs out and resumes at the same year', async () => {
    const db = createTestDb();
    const site = fakeMndot();
    const paused = await mndotLettings.run(context(db, site.fetch, NOW, { budget: { deadline: Date.now() + 60_000, queriesLeft: 1 } }));
    expect(paused).toEqual({ done: false, cursor: JSON.stringify({ year: 2099 }), rowsChanged: 0 });
    site.requests.length = 0;
    const resumed = await mndotLettings.run(context(db, site.fetch, NOW, { cursor: paused.cursor }));
    expect(resumed).toEqual({ done: true, cursor: null, rowsChanged: 4 });
    expect(site.requests).toEqual(['GET', 'GET', 'YEAR 2099', 'GO 2099', 'ALL 2099', 'CSV 990001', 'CSV 990002']);
  });

  it(`fetches at most ${CONTRACTS_PER_RUN} abstracts a run`, async () => {
    const db = createTestDb();
    const site = fakeMndot();
    const many = Array.from({ length: CONTRACTS_PER_RUN + 5 }, (_, index) => {
      const id = String(980000 + index);
      site.csv.set(id, { body: csvFor(id, [['0000999009', 'Example Paving, LLC', '$1.00']]), type: CSV_TYPE });
      return ['01/20/2099', `abstractCSV.aspx?ContractId=${id}`, id, '9999-01', 'Metro', '02/15/2099', `Job ${id}`];
    });
    site.rows.set('2099', many);
    const first = await mndotLettings.run(context(db, site.fetch, NOW));
    expect(first).toEqual({ done: false, cursor: JSON.stringify({ year: 2099 }), rowsChanged: CONTRACTS_PER_RUN * 2 });
    const second = await mndotLettings.run(context(db, site.fetch, NOW, { cursor: first.cursor }));
    expect(second).toEqual({ done: true, cursor: null, rowsChanged: 10 });
    expect((await db.prepare('SELECT COUNT(*) AS n FROM contract_awards').first())?.n).toBe(CONTRACTS_PER_RUN + 5);
  });

  it('does nothing when the tick has no budget left', async () => {
    const site = fakeMndot();
    const budget = { deadline: Date.now() + 60_000, queriesLeft: 0 };
    const result = await mndotLettings.run(context(createTestDb(), site.fetch, NOW, { cursor: '{"year":2099}', budget }));
    expect(result).toEqual({ done: false, cursor: '{"year":2099}', rowsChanged: 0 });
    expect(site.requests).toEqual([]);
  });

  it('is a weekly source', () => {
    expect(mndotLettings).toMatchObject({ id: SOURCE_ID, intervalHours: 168 });
    expect(FIRST_YEAR).toBe(2016);
  });
});

describe('mndot-lettings errors', () => {
  it('fails on an HTTP error from the search page', async () => {
    const site = fakeMndot();
    site.pageStatus = 503;
    await expect(mndotLettings.run(context(createTestDb(), site.fetch, NOW))).rejects.toThrow(
      'mndot-lettings: the abstract search page answered HTTP 503',
    );
  });

  it('fails when the year list has no year from 2016', async () => {
    const site = fakeMndot();
    site.years = ['2015', '1997'];
    await expect(mndotLettings.run(context(createTestDb(), site.fetch, NOW))).rejects.toThrow('has no year from 2016');
  });

  it('fails when the grid rows do not match the record count', async () => {
    const site = fakeMndot();
    site.totalOffset = 1;
    await expect(mndotLettings.run(context(createTestDb(), site.fetch, NOW))).rejects.toThrow(
      'mndot-lettings: 2099 lists 3 contracts but 2 rows parsed',
    );
  });

  it("fails on MnDOT's firewall rejection page instead of a CSV", async () => {
    const site = fakeMndot();
    site.csv.set('990002', {
      body: '<html><head><title>Request Rejected</title></head>\n<body>The requested URL was rejected.',
      type: 'text/html',
    });
    await expect(mndotLettings.run(context(createTestDb(), site.fetch, NOW))).rejects.toThrow(
      'mndot-lettings: contract 990002 CSV answered text/html: <html><head><title>Request Rejected</title></head> <body>The requested URL was rejected.',
    );
  });

  it('fails on a CSV with no content type or no body', async () => {
    const site = fakeMndot();
    site.csv.set('990002', { body: null, type: '' });
    await expect(mndotLettings.run(context(createTestDb(), site.fetch, NOW))).rejects.toThrow(
      'contract 990002 CSV answered no content type: ',
    );
    site.csv.set('990002', { body: null, type: CSV_TYPE });
    await expect(mndotLettings.run(context(createTestDb(), site.fetch, NOW))).rejects.toThrow(`CSV answered ${CSV_TYPE}: `);
  });

  it('fails on an HTTP error from a CSV', async () => {
    const site = fakeMndot();
    site.csv.delete('990002');
    await expect(mndotLettings.run(context(createTestDb(), site.fetch, NOW))).rejects.toThrow(
      'mndot-lettings: contract 990002 CSV answered HTTP 404',
    );
  });

  it('fails when the CSV is for another contract', async () => {
    const site = fakeMndot();
    site.csv.set('990002', { body: csvFor('990003', []), type: CSV_TYPE });
    await expect(mndotLettings.run(context(createTestDb(), site.fetch, NOW))).rejects.toThrow(
      'mndot-lettings: asked for contract 990002 but the CSV is 990003',
    );
  });
});

describe('mndot-lettings parsing', () => {
  it('reads hidden fields, decoding entities, and fails without a view state', () => {
    expect(hiddenFields(page('vs-1', [], null))).toEqual({
      __VIEWSTATE: 'vs-1',
      __VIEWSTATEGENERATOR: 'CB5059B5',
      __EVENTVALIDATION: 'vs-1&ev',
    });
    expect(() => hiddenFields('<html></html>')).toThrow('mndot-lettings: the abstract search page has no __VIEWSTATE');
  });

  it('reads the letting years, or none when the select is missing', () => {
    expect(lettingYears(page('vs-1', ['2027', '2026'], null))).toEqual([2027, 2026]);
    expect(lettingYears('<html></html>')).toEqual([]);
  });

  it('reads grid rows with blank cells and a page with no grid', () => {
    const html = page('vs-1', [], [['', 'abstractCSV.aspx?ContractId=990009', '990009', '', '', '', '']]);
    expect(parseGrid(html)).toEqual({
      rows: [{ contractId: '990009', lettingDate: null, spNumber: null, district: null, postedDate: null, jobDescription: '990009' }],
      total: 1,
    });
    expect(parseGrid(page('vs-1', [], null))).toEqual({ rows: [], total: 0 });
  });

  it('reads dollar amounts', () => {
    expect(cents('  $15,749,334.65')).toBe(1574933465);
    expect(cents('$1')).toBe(100);
    expect(cents('')).toBeNull();
    expect(cents('n/a')).toBeNull();
  });

  it('reads an abstract with no bidder block, short bidder rows and blank names', async () => {
    const noBidders = '"Letting Date","Contract Id"\r\n"01/20/2099","990001"\r\n';
    expect(await parseAbstract(stream(noBidders))).toEqual({ contractId: '990001', jobDescription: null, county: null, bidders: [] });
    const short = `${noBidders}\r\n"Bidder Number","Bidder Name","Bidder Amount"\r\n"0000999001","Example Paving, LLC"\r\n"0000999002"\r\n"0000999003",""," $5.00"\r\n`;
    expect((await parseAbstract(stream(short))).bidders).toEqual([{ ref: '0000999001', name: 'Example Paving, LLC', cents: null }]);
  });

  it('fails on an abstract with no Contract Id', async () => {
    await expect(parseAbstract(stream(''))).rejects.toThrow('mndot-lettings: the abstract CSV has no Contract Id header');
    await expect(parseAbstract(stream('"Contract Id","County"\r\n'))).rejects.toThrow('no Contract Id header');
  });

  it('maps a contract with no bidders, county or district', () => {
    const row = { contractId: '990009', lettingDate: null, spNumber: null, district: null, postedDate: null, jobDescription: 'Job' };
    const abstract = { contractId: '990009', jobDescription: null, county: null, bidders: [] };
    expect(toOpportunity(row, abstract)).toMatchObject({ department: null, description: null, due_at: null });
    expect(toAward(row, abstract)).toMatchObject({ awardee_name: null, awardee_name_norm: null, awardee_ref: null, award_cents: null });
  });

  it('stores an award with no bidders, and a low bidder whose name normalizes to nothing without people rows', async () => {
    const db = createTestDb();
    const site = fakeMndot();
    site.csv.set('990002', { body: csvFor('990002', []), type: CSV_TYPE });
    site.csv.set('990001', {
      body: csvFor('990001', [
        ['', '...', '$5.00'],
        ['', 'Sample Bridge Company', '$6.00'],
      ]),
      type: CSV_TYPE,
    });
    await mndotLettings.run(context(db, site.fetch, NOW));
    expect(await rows(db, 'SELECT source_record_id, awardee_name, awardee_name_norm FROM contract_awards ORDER BY id')).toEqual([
      { source_record_id: '990001', awardee_name: '...', awardee_name_norm: null },
      { source_record_id: '990002', awardee_name: null, awardee_name_norm: null },
    ]);
    expect(await bidders(db)).toEqual([
      { rank: 1, bidder_name: '...', bidder_name_norm: null, bidder_ref: null, bid_cents: 500 },
      { rank: 2, bidder_name: 'Sample Bridge Company', bidder_name_norm: 'SAMPLE BRIDGE', bidder_ref: null, bid_cents: 600 },
    ]);
    expect(await people(db)).toEqual([
      {
        name: 'Sample Bridge Company',
        name_norm: 'SAMPLE BRIDGE',
        entity_kind: 'business',
        shared_key: null,
        source_as_of: '2099-02-15',
        role: 'bidder',
        record_table: 'award_bidders',
      },
    ]);
  });
});
