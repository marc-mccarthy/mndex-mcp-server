import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  anokaCountyBids,
  anokaCountyBidsSource,
  CRAWL_DELAY_MS,
  HIGHWAY_URL,
  PURCHASING_URL,
  parseHighwayBids,
  parsePurchasingPage,
  SOURCE_ID,
} from '../src/ingest/anoka-county-bids.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

// The production source waits 10 seconds between its two pages; the tests read them with no wait.
const ingest = anokaCountyBidsSource(0).run;

type Row = Record<string, string>;
interface HighwayBid {
  opening: string;
  project_number: string;
  location: string;
  title: string;
  document_url: string;
}

const FIXTURE = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'anoka-county-bids.json'), 'utf8'));
const NOW = '2026-12-06T15:00:00Z';
const NEXT_DAY = '2026-12-07T15:00:00Z';
const TODAY = '2026-12-06';

// Same layout as the live page: header cells, then `data-th` cells whose labels carry the page's odd spacing; a key
// missing from a row leaves its cell out.
function table(headers: string[], labels: string[], rows: Row[], keys: string[]): string {
  const head = headers.map((header, index) => `<th scope="col" id="t1c${index + 1}"><p><b>${header}</b></p></th>`).join('');
  const body = rows
    .map(
      (row) =>
        `<tr class="textContent">${keys
          .map((key, index) => (row[key] === undefined ? '' : `<td  headers="t1c${index + 1}" data-th="${labels[index]}">${row[key]}</td>`))
          .join('')}</tr>`,
    )
    .join('');
  return `<table ><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function purchasingHtml(current: Row[], awarded: Row[]): string {
  const currentKeys = ['Bid#', 'Description', 'Opening Date'];
  const awardedKeys = ['Bid #', 'Description', 'Awarded To', 'Award Amount (if available)'];
  return `<h2>Current Solicitations</h2>${table(['Bid#&nbsp;&nbsp;', 'Description', 'Opening Date'], currentKeys, current, currentKeys)}
<h2>Awarded Solicitations</h2>${table(
    ['Bid&nbsp;#', 'Description', 'Awarded To', 'Award Amount <br>​(if available)'],
    ['Bid #', 'Description', 'Awarded To', 'Award Amount  ​(if available)'],
    awarded,
    awardedKeys,
  )}`;
}

function highwayItem(bid: HighwayBid): string {
  const [date, time] = [bid.opening.replace(/\s+\d{1,2}:\d{2} [AP]M$/, ''), /\d{1,2}:\d{2} [AP]M$/.exec(bid.opening)?.[0]];
  return `<li class="InfoAdvanced widgetItem fr-view">
	<p><strong data-pasted="true">${date}</strong><br>${time === undefined ? '' : `<strong>${time}</strong><br>`}${bid.project_number}&nbsp;<br>${bid.location}<br><a href="${bid.document_url}" target="_blank" rel="noopener">${bid.title}</a></p>
</li>`;
}

const highwayHtml = (bids: HighwayBid[]) => `<ol>${bids.map(highwayItem).join('')}</ol>`;

function fakeSite() {
  const state = {
    current: structuredClone(FIXTURE.current_solicitations) as Row[],
    awarded: structuredClone(FIXTURE.awarded_solicitations) as Row[],
    highway: structuredClone(FIXTURE.highway_bids) as HighwayBid[],
    highwayRaw: null as string | null,
    statuses: new Map<string, number>(),
    requests: [] as string[],
  };
  const fetch: SourceFetch = async (url) => {
    state.requests.push(url);
    const status = state.statuses.get(url);
    if (status !== undefined) return new Response('error', { status });
    if (url === PURCHASING_URL) return new Response(purchasingHtml(state.current, state.awarded));
    if (url === HIGHWAY_URL) return new Response(state.highwayRaw ?? highwayHtml(state.highway));
    throw new Error(`unexpected request ${url}`);
  };
  return Object.assign(state, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, now: string, queries = 900): IngestContext {
  return { db, fetch, now, cursor: null, firstLoad: true, budget: { deadline: Date.now() + 60_000, queriesLeft: queries } };
}

async function rows<T = Record<string, unknown>>(db: D1Database, sql: string): Promise<T[]> {
  return (await db.prepare(sql).all<T>()).results;
}

async function opportunity(db: D1Database, id: string) {
  return (await rows(db, `SELECT * FROM opportunities WHERE source_record_id = '${id}'`))[0];
}

async function awards(db: D1Database) {
  return rows(
    db,
    'SELECT source_record_id, opportunity_source_record_id, awardee_name, award_cents, removed_at FROM contract_awards ORDER BY source_record_id',
  );
}

async function people(db: D1Database) {
  return rows(db, 'SELECT name, name_norm, entity_kind, role, removed_at FROM people_index ORDER BY name');
}

async function firstLoad() {
  const db = createTestDb();
  const site = fakeSite();
  const result = await ingest(context(db, site.fetch, NOW));
  return { db, site, result };
}

describe('anoka-county-bids', () => {
  it('stores current, awarded and highway bids from both pages', async () => {
    const { db, site, result } = await firstLoad();
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 6 });
    expect(site.requests).toEqual([PURCHASING_URL, HIGHWAY_URL]);
    expect(await opportunity(db, '2099-01')).toMatchObject({
      source_id: SOURCE_ID,
      fetched_at: NOW,
      source_as_of: null,
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
      agency_id: 'county-anoka',
      department: 'Purchasing',
      title: 'Example Parking Lot Resurfacing',
      description: [
        'RFB - Example Parking Lot Resurfacing',
        'Authorized Representative: Pat.Example@example.gov',
        'Bids will be accepted via email to: Pat.Example@example.gov no later than 3:00 PM on Tuesday, December 22, 2026.',
      ].join('\n'),
      solicitation_type: 'bid',
      agency_number: '2099-01',
      status: 'open',
      status_raw: 'Current Solicitations',
      due_at: '2026-12-22T21:00:00Z',
      county_fips: '27003',
      contact: 'Pat.Example@example.gov',
      detail_url: PURCHASING_URL,
      documents: null,
    });
    expect(await opportunity(db, 'N/A:Example Youth Services Letter of Interest (Not posted on Public Purchase)')).toMatchObject({
      solicitation_type: 'loi',
      agency_number: null,
      due_at: '2026-12-18T22:30:00Z',
      contact: null,
    });
    expect(await opportunity(db, '2099-02')).toMatchObject({
      title: 'Example Garage Roof Replacement',
      description: null,
      status: 'awarded',
      status_raw: 'Awarded Solicitations',
    });
    expect(await opportunity(db, '2099-03')).toMatchObject({
      solicitation_type: 'rfp',
      status: 'cancelled',
      status_raw: 'No Award - Bids rejected',
    });
    expect(await opportunity(db, 'SP 002-999-001')).toMatchObject({
      department: 'Highway Department',
      title: 'Intersection of CSAH 99 and CR 999',
      category: 'Highway construction',
      agency_number: 'SP 002-999-001',
      state_project_number: '002-999-001',
      status: 'open',
      status_raw: 'Advertisements for Bid',
      due_at: '2099-01-12T16:00:00Z',
      city_name: 'Example',
      detail_url: HIGHWAY_URL,
      documents: JSON.stringify([
        { title: 'Intersection of CSAH 99 and CR 999', url: 'https://www.anokacountymn.gov/DocumentCenter/View/99999' },
      ]),
    });
    expect(await awards(db)).toEqual([
      {
        source_record_id: '2099-02:1',
        opportunity_source_record_id: '2099-02',
        awardee_name: 'Example Roofing Co.',
        award_cents: 12_345_600,
        removed_at: null,
      },
    ]);
    expect(await rows(db, 'SELECT contract_number, award_text FROM contract_awards')).toEqual([
      { contract_number: '2099-02', award_text: 'Awarded To: Example Roofing Co.; Award Amount: $123,456.00' },
    ]);
    expect(await people(db)).toEqual([
      { name: 'Example Roofing Co.', name_norm: 'EXAMPLE ROOFING', entity_kind: 'business', role: 'awardee', removed_at: null },
    ]);
  });

  it('registers a daily source that honors the 10-second crawl delay', () => {
    expect(anokaCountyBids).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
    expect(CRAWL_DELAY_MS).toBe(10_000);
  });

  it('changes nothing on a rerun of the same pages', async () => {
    const { db, site } = await firstLoad();
    const result = await ingest(context(db, site.fetch, NEXT_DAY));
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(await opportunity(db, '2099-01')).toMatchObject({ fetched_at: NEXT_DAY, changed_at: NOW });
    expect(await people(db)).toHaveLength(1);
  });

  it('closes a current bid once its opening date has passed', async () => {
    const { db, site } = await firstLoad();
    const result = await ingest(context(db, site.fetch, '2026-12-23T15:00:00Z'));
    expect(result.rowsChanged).toBe(2);
    expect(await opportunity(db, '2099-01')).toMatchObject({ status: 'closed', changed_at: '2026-12-23T15:00:00Z' });
  });

  it('keeps the current description when a bid moves to the awarded table', async () => {
    const { db, site } = await firstLoad();
    site.current.shift();
    site.awarded.unshift({
      'Bid #': '2099-01',
      Description: 'RFB - Example Parking Lot Resurfacing&nbsp;<div><br></div>',
      'Awarded To': 'Example Paving (North Lot)<div>Example Asphalt Inc. (South Lot)</div>',
      'Award Amount (if available)': '$387,000.00<div>$2,094.195</div>',
    });
    await ingest(context(db, site.fetch, NEXT_DAY));
    expect(await opportunity(db, '2099-01')).toMatchObject({
      status: 'awarded',
      removed_at: null,
      contact: 'Pat.Example@example.gov',
      due_at: '2026-12-22T21:00:00Z',
      changed_at: NEXT_DAY,
    });
    expect((await opportunity(db, '2099-01')).description).toContain('Authorized Representative');
    expect((await awards(db)).slice(0, 2)).toEqual([
      {
        source_record_id: '2099-01:1',
        opportunity_source_record_id: '2099-01',
        awardee_name: 'Example Paving',
        award_cents: 38_700_000,
        removed_at: null,
      },
      {
        source_record_id: '2099-01:2',
        opportunity_source_record_id: '2099-01',
        awardee_name: 'Example Asphalt Inc.',
        award_cents: null,
        removed_at: null,
      },
    ]);
    expect(await rows(db, "SELECT award_text FROM contract_awards WHERE source_record_id = '2099-01:2'")).toEqual([
      { award_text: 'Awarded To: Example Paving (North Lot); Example Asphalt Inc. (South Lot); Award Amount: $387,000.00; $2,094.195' },
    ]);
    expect((await people(db)).map((row) => [row.name, row.entity_kind])).toEqual([
      ['Example Asphalt Inc.', 'business'],
      ['Example Paving', 'unknown'],
      ['Example Roofing Co.', 'business'],
    ]);
  });

  it('pairs amounts with awardees only when the counts match', async () => {
    const { db, site } = await firstLoad();
    site.awarded[0]['Awarded To'] = 'Example Roofing Co.<div>Example Gutters LLC</div>';
    await ingest(context(db, site.fetch, NEXT_DAY));
    expect((await awards(db)).map((row) => [row.source_record_id, row.award_cents])).toEqual([
      ['2099-02:1', null],
      ['2099-02:2', null],
    ]);
  });

  it('removes an award and its people_index row when the awardee list shrinks or changes', async () => {
    const { db, site } = await firstLoad();
    site.awarded[0]['Awarded To'] = 'Example Roofing Co.<div>Example Gutters LLC</div>';
    site.awarded[0]['Award Amount (if available)'] = '$1.00<div>$2.00</div>';
    await ingest(context(db, site.fetch, NEXT_DAY));
    expect(await people(db)).toHaveLength(2);
    site.awarded[0]['Awarded To'] = 'Other Roofing Co.';
    site.awarded[0]['Award Amount (if available)'] = '$1.00';
    const later = '2026-12-08T15:00:00Z';
    await ingest(context(db, site.fetch, later));
    expect(await awards(db)).toEqual([
      {
        source_record_id: '2099-02:1',
        opportunity_source_record_id: '2099-02',
        awardee_name: 'Other Roofing Co.',
        award_cents: 100,
        removed_at: null,
      },
      {
        source_record_id: '2099-02:2',
        opportunity_source_record_id: '2099-02',
        awardee_name: 'Example Gutters LLC',
        award_cents: 200,
        removed_at: later,
      },
    ]);
    expect((await people(db)).map((row) => [row.name, row.removed_at])).toEqual([
      ['Example Gutters LLC', later],
      ['Other Roofing Co.', null],
    ]);
  });

  it('removes the awards of a bid that becomes No Award, and restores one that comes back', async () => {
    const { db, site } = await firstLoad();
    site.awarded[0]['Awarded To'] = 'No Award - Rebid';
    await ingest(context(db, site.fetch, NEXT_DAY));
    expect(await opportunity(db, '2099-02')).toMatchObject({ status: 'cancelled' });
    expect((await awards(db))[0]).toMatchObject({ removed_at: NEXT_DAY });
    expect((await people(db))[0]).toMatchObject({ removed_at: NEXT_DAY });
    site.awarded[0]['Awarded To'] = 'Example Roofing Co.';
    await ingest(context(db, site.fetch, '2026-12-08T15:00:00Z'));
    expect((await awards(db))[0]).toMatchObject({ removed_at: null });
    expect(await people(db)).toEqual([expect.objectContaining({ name: 'Example Roofing Co.', removed_at: null })]);
  });

  it('marks rows gone from both pages removed and keeps their awards', async () => {
    const { db, site } = await firstLoad();
    site.awarded.shift();
    site.highway = [{ ...site.highway[0], project_number: 'SP 002-999-002', title: 'Example Road' }];
    const result = await ingest(context(db, site.fetch, NEXT_DAY));
    expect(result.rowsChanged).toBe(3);
    expect(await opportunity(db, '2099-02')).toMatchObject({ removed_at: NEXT_DAY });
    expect(await opportunity(db, 'SP 002-999-001')).toMatchObject({ removed_at: NEXT_DAY });
    expect((await awards(db))[0]).toMatchObject({ removed_at: null });
  });

  it('keeps the stored highway bids when the highway page lists no bid entries, which may be a changed layout', async () => {
    const { db, site } = await firstLoad();
    site.awarded.shift();
    site.highwayRaw = '<ol><li class="InfoAdvanced widgetItem fr-view"> <p>Highway Department</p> </li></ol>';
    await ingest(context(db, site.fetch, NEXT_DAY));
    expect(await opportunity(db, 'SP 002-999-001')).toMatchObject({ removed_at: null });
    expect(await opportunity(db, '2099-02')).toMatchObject({ removed_at: NEXT_DAY });
  });

  it('keeps a highway bid that still names its project but lost its link from being marked removed', async () => {
    const db = createTestDb();
    const site = fakeSite();
    const second = { ...site.highway[0], project_number: 'SP 002-999-002', title: 'Example Road' };
    const third = { ...site.highway[0], project_number: 'SP 002-999-003', title: 'Other Road' };
    site.highway.push(second, third);
    await ingest(context(db, site.fetch, NOW));
    expect(await opportunity(db, 'SP 002-999-002')).toMatchObject({ removed_at: null });

    const noProject = '<li class="InfoAdvanced widgetItem"><p>Tuesday, January 12, 2099<br>Example road</p></li>';
    const linkless = highwayHtml(site.highway).replace(/<a href="[^"]*"[^>]*>Example Road<\/a>/, 'Example Road');
    site.highwayRaw = `${linkless}${noProject}`;
    const ctx = context(db, site.fetch, NEXT_DAY);
    await ingest(ctx);
    expect(ctx.skips).toMatchObject({ skipped: 2, first: expect.stringContaining('highway bid has an unknown layout') });
    expect(await opportunity(db, 'SP 002-999-002')).toMatchObject({ removed_at: null });
    expect(await opportunity(db, 'SP 002-999-001')).toMatchObject({ removed_at: null });
    expect(await opportunity(db, 'SP 002-999-003')).toMatchObject({ removed_at: null });
  });

  it('stores an award with a blank amount, and none for a blank or unreadable awardee', async () => {
    const { db, site } = await firstLoad();
    site.awarded = [
      { 'Bid #': '2099-04', Description: 'Snow Plowing', 'Awarded To': '(Pending)', 'Award Amount (if available)': '&nbsp;' },
      { 'Bid #': '2099-05', Description: 'RFQ - Example Survey', 'Awarded To': '&nbsp;', 'Award Amount (if available)': '' },
      { 'Bid #': '2099-06', Description: 'RFI - Example Study', 'Awarded To': '—', 'Award Amount (if available)': '' },
      { Description: 'RFP - Example Plan', 'Awarded To': 'Example Planners LLC' },
    ];
    await ingest(context(db, site.fetch, NEXT_DAY));
    expect(await opportunity(db, '2099-04')).toMatchObject({ title: 'Snow Plowing', solicitation_type: 'bid', status: 'awarded' });
    expect(await opportunity(db, '2099-05')).toMatchObject({ solicitation_type: 'rfq', status: 'awarded' });
    expect(await opportunity(db, '2099-06')).toMatchObject({ solicitation_type: 'rfi' });
    expect(
      await rows(
        db,
        "SELECT source_record_id, awardee_name, award_text FROM contract_awards WHERE removed_at IS NULL AND source_record_id <> '2099-02:1'",
      ),
    ).toEqual([
      { source_record_id: '2099-04:1', awardee_name: '(Pending)', award_text: 'Awarded To: (Pending)' },
      { source_record_id: '2099-06:1', awardee_name: '—', award_text: 'Awarded To: —' },
      { source_record_id: 'N/A:Example Plan:1', awardee_name: 'Example Planners LLC', award_text: 'Awarded To: Example Planners LLC' },
    ]);
    expect(await opportunity(db, 'N/A:Example Plan')).toMatchObject({ agency_number: null, solicitation_type: 'rfp' });
    expect((await people(db)).map((row) => row.name)).toEqual(['(Pending)', 'Example Planners LLC', 'Example Roofing Co.']);
  });

  it('reads due dates with no time, bad dates, bare prefixes and missing cells', () => {
    const html = purchasingHtml(
      [
        { 'Bid#': '2099-07', Description: 'RFP - Example Audit<div>Proposals due by email.</div>', 'Opening Date': '12/18/2026' },
        { 'Bid#': '', Description: 'RFP - ', 'Opening Date': 'TBD' },
        { Description: '', 'Opening Date': '1/5/2026' },
        { 'Bid#': '2099-08', 'Opening Date': '1/6/2026' },
      ],
      [],
    );
    const { opportunities, awards: parsed } = parsePurchasingPage(html, TODAY);
    expect(parsed.size).toBe(0);
    expect(opportunities.get('2099-07')).toMatchObject({
      due_at: '2026-12-18',
      status: 'open',
      description: 'RFP - Example Audit\nProposals due by email.',
    });
    expect(opportunities.get('N/A:RFP -')).toMatchObject({ title: 'RFP -', due_at: null, status: 'unknown' });
    expect(opportunities.get('N/A:')).toMatchObject({ title: '', description: null, due_at: '2026-01-05', status: 'closed' });
    expect(opportunities.get('2099-08')).toMatchObject({ title: '', agency_number: '2099-08', due_at: '2026-01-06' });
  });

  it("reads the highway page's bid and leaves out its contact widgets, which share the bid list markup", () => {
    // The list items of the live page on 2026-12-07, which failed as "highway bid has an unknown layout: ".
    const html = `<ol class="pageStyles semanticList"><li class="InfoAdvanced widgetItem fr-view">
	<p><strong data-pasted="true">Tuesday, January 12, 2027</strong><br><strong>10:00 AM</strong><br>SP 002-607-029&nbsp;<br>City of Andover, Anoka County<br><a href="/DocumentCenter/View/44527" target="_blank" rel="noopener">Intersection of CSAH 7 (7th Avenue NW) and CR 158 (165th Avenue NW)</a></p>
</li></ol><ol class="pageStyles semanticList"><li class="InfoAdvanced widgetItem fr-view">
	<p><a href="https://www.anokacounty.us/"><img src="/ImageRepository/Document?documentId=29726" class="fr-dib" alt="Anoka County Highway Department Homepage"></a></p>
</li></ol><ol class="pageStyles semanticList"><li class="InfoAdvanced widgetItem fr-view"> <p>Highway Department</p> </li>
<li class="InfoAdvanced widgetItem fr-view"> <p>1440 Bunker Lake Boulevard NW</p> </li>
<li class="InfoAdvanced widgetItem fr-view"> <p>Andover, MN 55304</p> </li>
<li class="InfoAdvanced widgetItem fr-view"> <p>Phone: <a href="tel: Phone: 763-324-3100">763-324-3100</a></p> </li>
<li class="InfoAdvanced widgetItem fr-view"> <p><a href="mailto: RS-HwyDept-Support@anokacountymn.gov">Email the Highway Department</a></p> </li></ol>`;
    const holder = {};
    const bids = parseHighwayBids(html, TODAY, holder);
    expect([...bids.keys()]).toEqual(['SP 002-607-029']);
    expect(bids.get('SP 002-607-029')).toMatchObject({ city_name: 'Andover', due_at: '2027-01-12T16:00:00Z', status: 'open' });
    expect(holder).toEqual({ skips: { checked: 1, skipped: 0, first: null } });
  });

  it('skips and counts a dated highway entry it cannot read when the other bids read', () => {
    const broken = '<li class="InfoAdvanced widgetItem"><p>Tuesday, January 12, 2099<br>Example road</p></li>';
    const holder = {};
    const bids = parseHighwayBids(`${highwayHtml(FIXTURE.highway_bids)}${broken}`, TODAY, holder);
    expect(bids.size).toBe(FIXTURE.highway_bids.length);
    expect(holder).toMatchObject({
      skips: { skipped: 1, first: `${SOURCE_ID}: highway bid has an unknown layout: Tuesday, January 12, 2099 | Example road` },
    });
  });

  it('reads highway bids with no time, no city or an empty link', () => {
    const bids = parseHighwayBids(
      highwayHtml([
        {
          opening: 'Monday, March 1, 2027',
          project_number: 'SAP 002-998-002',
          location: 'Anoka County',
          title: '',
          document_url: '/DocumentCenter/View/1',
        },
        { opening: 'Someday', project_number: 'SP 002-998-003', location: 'Lino Lakes', title: 'Example Road', document_url: '/x' },
      ]),
      TODAY,
    );
    expect(bids.get('SP 002-998-002')).toMatchObject({ title: 'SP 002-998-002', due_at: '2027-03-01', status: 'open', city_name: null });
    expect(bids.get('SP 002-998-003')).toMatchObject({ due_at: null, status: 'unknown', city_name: null });
  });

  it('refuses an empty purchasing page, an HTTP error and an unknown highway layout', async () => {
    const db = createTestDb();
    const site = fakeSite();
    site.current = [];
    site.awarded = [];
    await expect(ingest(context(db, site.fetch, NOW))).rejects.toThrow('the purchasing page has no bids');
    const errors = fakeSite();
    errors.statuses.set(HIGHWAY_URL, 503);
    await expect(ingest(context(db, errors.fetch, NOW))).rejects.toThrow(`${HIGHWAY_URL} answered HTTP 503`);
    const layout = fakeSite();
    layout.highwayRaw = '<li class="InfoAdvanced widgetItem"><p>Tuesday, January 12, 2099<br>Example road</p></li>';
    await expect(ingest(context(db, layout.fetch, NOW))).rejects.toThrow('highway bid has an unknown layout');
    expect(await rows(db, 'SELECT id FROM opportunities')).toEqual([]);
  });

  it('waits for budget before reading anything', async () => {
    const db = createTestDb();
    const site = fakeSite();
    expect(await ingest(context(db, site.fetch, NOW, 0))).toEqual({ done: false, cursor: null, rowsChanged: 0 });
    expect(site.requests).toEqual([]);
  });
});
