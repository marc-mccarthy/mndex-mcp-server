import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import {
  ingestRochesterPermits,
  ROOT_FOLDER_ID,
  rochesterPermits,
  type SheetRecord,
  sheetRecords,
  toPermit,
  WEBLINK,
} from '../src/ingest/rochester-permits.js';
import { type Skips, tooManySkipped } from '../src/ingest/skips.js';
import type { IngestContext } from '../src/ingest/source.js';
import { readFirstSheet } from '../src/ingest/xlsx.js';
import { createTestDb } from './d1.js';
import { buildXlsx } from './xlsx-file.js';

type Cells = Record<string, string>;
interface Sheet {
  title_row: Cells;
  header_row: Cells;
  rows: Cells[];
}
interface Entry {
  name: string;
  entryId: number;
  type: number;
  extension: string;
  data: unknown[];
}

const FIXTURE: { folderListing: { data: { results: Entry[] } }; detailSheet: Sheet; olderDetailSheet: Sheet } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'rochester-permits.json'), 'utf8'),
);
const NOW = '2026-12-06T15:00:00Z';
const LATER = '2026-12-07T15:00:00Z';
const ARCHIVE_ID = 10;
const YEAR_2017_ID = 11;
const YEAR_2018_ID = 12;
const YEAR_2026_ID = 9000001;
const SEPT_2026 = 9000101;
const JAN_2018 = 1201;

function sheetCells(sheet: Sheet, rows: Cells[] = sheet.rows): Cells {
  return Object.assign({}, sheet.title_row, sheet.header_row, ...rows);
}

const folder = (name: string, entryId: number): Entry => ({
  name,
  entryId,
  type: 0,
  extension: '',
  data: [name, entryId, null, 0, null, 0, null, 257, '4/16/2026 3:56:04 PM', '4/16/2026 3:57:21 PM'],
});
const doc = (name: string, entryId: number, extension: string, modified: string): Entry => ({
  name,
  entryId,
  type: -2,
  extension,
  data: [name, entryId, null, -2, null, -2, extension, 17, modified, modified],
});

function folders(): Record<number, Entry[]> {
  return {
    [ROOT_FOLDER_ID]: [folder('*Archive', ARCHIVE_ID), folder('2026', YEAR_2026_ID)],
    [ARCHIVE_ID]: [folder('2017', YEAR_2017_ID), folder('2018', YEAR_2018_ID), doc('Index', 99, 'pdf', '1/1/2020 1:00:00 PM')],
    [YEAR_2017_ID]: [doc('2017.12 Detail Report Spreadsheet', 1101, 'xls', '1/5/2018 1:00:00 PM')],
    [YEAR_2018_ID]: [
      doc('2018.01 Detail Report Spreadsheet', JAN_2018, 'xlsx', '2/5/2018 1:00:00 PM'),
      doc('2018.01 Monthly Report', 1202, 'pdf', '2/5/2018 1:00:00 PM'),
      doc('2018.01 Detail Report Spreadsheet (draft)', 1203, 'xlsx', '2/5/2018 1:00:00 PM'),
      folder('2018.13', 1204),
    ],
    [YEAR_2026_ID]: FIXTURE.folderListing.data.results,
  };
}

async function fakeWebLink() {
  const site = {
    folders: folders(),
    files: {
      [SEPT_2026]: await buildXlsx(sheetCells(FIXTURE.detailSheet)),
      [JAN_2018]: await buildXlsx(sheetCells(FIXTURE.olderDetailSheet), 0),
    } as Record<number, Uint8Array<ArrayBuffer>>,
    totals: {} as Record<number, number>,
    listing: undefined as ((folderId: number) => Response | undefined) | undefined,
    requests: [] as string[],
  };
  const fetch: SourceFetch = async (url, init) => {
    if (url === `${WEBLINK}/FolderListingService.aspx/GetFolderListing2`) {
      expect(init).toMatchObject({ method: 'POST', headers: { 'content-type': 'application/json' } });
      const body = JSON.parse(init?.body as string);
      expect(body).toMatchObject({ repoName: 'ROCHESTER', getNewListing: true, end: body.start + 100 });
      site.requests.push(`list ${body.folderId} ${body.start}`);
      const special = site.listing?.(body.folderId);
      if (special !== undefined) return special;
      const entries = site.folders[body.folderId];
      return Response.json({
        data: {
          results: entries.slice(body.start, body.end),
          totalEntries: site.totals[body.folderId] ?? entries.length,
          failed: false,
          errMsg: null,
        },
      });
    }
    const docid = Number(new URL(url).searchParams.get('docid'));
    expect(url).toBe(`${WEBLINK}/ElectronicFile.aspx?docid=${docid}&dbid=0&repo=ROCHESTER`);
    site.requests.push(`file ${docid}`);
    const file = site.files[docid];
    return file === undefined ? new Response('missing', { status: 404 }) : new Response(file);
  };
  return Object.assign(site, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, now: string, cursor: string | null, queriesLeft = 900): IngestContext {
  return { db, fetch, now, cursor, firstLoad: cursor === null, budget: { deadline: Date.now() + 60_000, queriesLeft } };
}

async function rows<T = Record<string, unknown>>(db: D1Database, sql: string): Promise<T[]> {
  return (await db.prepare(sql).all<T>()).results;
}

function record(overrides: Partial<SheetRecord> = {}): SheetRecord {
  return {
    type: 'Commercial Bldg',
    category: 'Addition\n',
    alteration: '',
    addition: '',
    id: 'R26-0001CB',
    issued: '46282',
    address: '100 SW EXAMPLE RD, ROCHESTER, MN 55900',
    valuation: '250000',
    description: 'Addition of offices\nto an example building.',
    contractor: 'EXAMPLE BUILDERS INC\nPAT SAMPLE\n1 EXAMPLE AVE\nEXAMPLETOWN, MN 55000',
    owner: 'EXAMPLE HOLDINGS LLC\n100  EXAMPLE RD SW\nROCHESTER, MN 55900',
    ...overrides,
  };
}

describe('rochester-permits', () => {
  it('runs daily', () => {
    expect(rochesterPermits).toMatchObject({ id: 'rochester-permits', intervalHours: 24 });
  });

  it('maps a spreadsheet row to the permits columns and its contacts', () => {
    expect(toPermit(record())).toEqual({
      row: {
        permit_number: 'R26-0001CB',
        agency_id: 'city-rochester',
        city_name: 'Rochester',
        county_fips: '27109',
        permit_type: 'Commercial Bldg',
        sub_type: 'Addition',
        work_type: null,
        description: 'Addition of offices to an example building.',
        status: 'issued',
        issued_on: '2026-09-17',
        address: '100 SW EXAMPLE RD, ROCHESTER, MN 55900',
        address_norm: '100 EXAMPLE RD SW|ROCHESTER',
        valuation_cents: 25000000,
        contractor_name: 'EXAMPLE BUILDERS INC',
        contractor_name_norm: 'EXAMPLE BUILDERS',
      },
      contractor: { name: 'EXAMPLE BUILDERS INC', address: 'PAT SAMPLE, 1 EXAMPLE AVE, EXAMPLETOWN, MN 55000' },
      owner: { name: 'EXAMPLE HOLDINGS LLC', address: '100 EXAMPLE RD SW, ROCHESTER, MN 55900' },
    });
  });

  it('reads work types, owner-pulled permits, missing values and odd addresses', () => {
    const map = (overrides: Partial<SheetRecord>) => toPermit(record(overrides));
    expect(map({ alteration: 'Kitchen', addition: 'Deck' }).row.work_type).toBe('Kitchen');
    expect(map({ addition: 'Deck' }).row.work_type).toBe('Deck');
    expect(map({ contractor: 'owner', owner: '*' })).toMatchObject({
      row: { contractor_name: null, contractor_name_norm: null },
      contractor: null,
      owner: null,
    });
    expect(map({ contractor: '\n ', owner: 'DOE, ALEX' })).toMatchObject({ contractor: null, owner: { name: 'DOE, ALEX', address: null } });
    expect(map({ issued: '', valuation: ' ' }).row).toMatchObject({ issued_on: null, valuation_cents: null });
    expect(map({ valuation: '1234.567' }).row.valuation_cents).toBe(123457);
    const norm = (address: string) => map({ address }).row.address_norm;
    expect(norm('300 SE TEST ST, STE# 10, ROCHESTER, MN 55900')).toBe('300 TEST ST SE|ROCHESTER');
    expect(norm('100 BROADWAY AVE, ROCHESTER, MN 55900')).toBe('100 BROADWAY AVE|ROCHESTER');
    expect(norm('12 SW, ROCHESTER, MN 55900')).toBe('12 SW|ROCHESTER');
    expect(norm('NW EXAMPLE AVE, ROCHESTER, MN 55900')).toBeNull();
    expect(norm('100 EXAMPLE AVE')).toBeNull();
    expect(map({ address: ' ' }).row).toMatchObject({ address: null, address_norm: null });
    expect(() => map({ id: ' ' })).toThrow('rochester-permits: a permit has no Permit ID');
    expect(() => map({ issued: '9/1/2026' })).toThrow('rochester-permits: R26-0001CB has a non-numeric issued "9/1/2026"');
    expect(() => map({ valuation: '$5' })).toThrow('rochester-permits: R26-0001CB has a non-numeric valuation "$5"');
  });

  it('finds columns by header text in both layouts and skips rows with no Permit ID', async () => {
    const current = sheetRecords(await readFirstSheet(await buildXlsx(sheetCells(FIXTURE.detailSheet))), 'new');
    expect(current.map((r) => r.id)).toEqual(['R26-0001CB', 'R26-0002RM', 'R25-0003CB']);
    expect(current[0]).toMatchObject({ type: 'Commercial Bldg', category: 'Addition', issued: '46282', valuation: '250000' });
    const older = sheetRecords(await readFirstSheet(await buildXlsx(sheetCells(FIXTURE.olderDetailSheet))), 'old');
    expect(older).toEqual([
      {
        type: 'Commercial Bldg',
        category: 'Alteration',
        alteration: '',
        addition: '',
        id: 'R17-0004CB',
        issued: '43108',
        address: '400 NW EXAMPLE AVE, ROCHESTER, MN 55900',
        valuation: '6000',
        description: 'Interior alteration, new offices',
        contractor: 'OWNER',
        owner: '*',
      },
    ]);
    expect(() => sheetRecords([['Title'], ['Type of Permit']], '2018.02 Detail Report Spreadsheet')).toThrow(
      'rochester-permits: 2018.02 Detail Report Spreadsheet has no Permit ID header row',
    );
    expect(() => sheetRecords([['Permit ID', 'Type of Permit']], '2018.02 Detail Report Spreadsheet')).toThrow(
      'rochester-permits: 2018.02 Detail Report Spreadsheet has no "Category" column',
    );
  });

  it('reads the 2018.03 header, which spells the type column "Type of Permt"', () => {
    // The first rows of the live 2018.03 file, which failed the live run; the contractor's contact person is made up.
    const rows = [
      ['City of Rochester, MN  March 2018 Monthly Detail List'],
      [
        'Type of Permt',
        'Category',
        'Alteration Description',
        'Addition Description',
        'Permit #',
        'Issue Date',
        'Parcel',
        'Address',
        'Quadrant',
        'Const Type Code',
        'Principal Bldg Use',
        'Occupancy',
        'Valuation',
        'Work Description',
        'Contractor',
        'Owner',
      ],
      [
        'Commercial Bldg',
        'Alteration',
        '',
        '',
        'R18-0013CB',
        '43160',
        '078602',
        '200 SW 1 ST, ROCHESTER, MN 55902',
        'SW',
        '',
        'Business',
        '',
        '15900',
        'Alteration of existing space to create additional workstations 11th floor. (Mayo Clinic R7246)',
        'ALVIN E BENIKE, INC\r\nPAT SAMPLE\r\n2960  W Hwy 14\r\nROCHESTER, MN 55901',
        'MAYO Clinic\r\n200  1 ST SW\r\nROCHESTER, MN 55905',
      ],
    ];
    const [record] = sheetRecords(rows, '2018.03 Detail Report Spreadsheet');
    expect(toPermit(record).row).toMatchObject({
      permit_number: 'R18-0013CB',
      permit_type: 'Commercial Bldg',
      issued_on: '2018-03-01',
      valuation_cents: 1590000,
      contractor_name: 'ALVIN E BENIKE, INC',
    });
  });

  it('reads the 2021.01 header, whose names differ in every column, in any case', () => {
    // The live 2021.01 file's header and first row (it starts in column B); the owner is made up.
    const header = ['', 'Sub Type Level', 'CATEGORY LEVEL', 'Alteration Description', 'Addition Description', 'Alt ID', 'EP FILTER'];
    const rest = ['Parcel All', 'Address Info', 'Street Direction', 'Const Type Code', 'Principal Bldg Use', 'Occupancy Desc'];
    const tail = ['EP VAL CON', 'EP VAL CAL', 'Work Description', 'Lic Prof', 'Owner'];
    const row = [
      '',
      'Commercial Bldg',
      'Alteration',
      '',
      '',
      'R20-0249CB',
      '44201',
      '085618',
      '6101 NW ROME CIR, ROCHESTER, MN 55901',
      'NW',
      '999',
      'Business',
      '',
      '40000',
      '0',
      'Adding interior walls, bathroom and utility room. (Q Realty Group)',
      'OWNER',
      'Pat Sample\r\n1 Sample Dr NE\r\nROCHESTER, MN 55906',
    ];
    const [record] = sheetRecords([[], [...header, ...rest, ...tail], row], '2021.01 Detail Report Spreadsheet');
    expect(toPermit(record)).toMatchObject({
      row: {
        permit_number: 'R20-0249CB',
        permit_type: 'Commercial Bldg',
        sub_type: 'Alteration',
        issued_on: '2021-01-05',
        valuation_cents: 4000000,
      },
      contractor: null,
      owner: { name: 'Pat Sample' },
    });
  });

  it('skips and counts a spreadsheet it cannot read, loads the others, and tries it again on the next pass', async () => {
    const site = await fakeWebLink();
    const good = site.files[JAN_2018];
    site.files[JAN_2018] = await buildXlsx({ A1: 'Permit ID', B1: 'Issue Date', A2: 'R18-0001CB', B2: '43101' });
    const ctx = context(createTestDb(), site.fetch, NOW, null);
    const result = await ingestRochesterPermits(ctx);
    expect(JSON.parse(result.cursor as string).loaded).not.toHaveProperty(String(JAN_2018));
    expect(ctx.skips).toMatchObject({
      skipped: 1,
      first: 'rochester-permits: 2018.01 Detail Report Spreadsheet has no "Permit Type" column',
    });
    expect(await rows(ctx.db, 'SELECT COUNT(*) AS n FROM permits')).toEqual([{ n: 3 }]);

    site.requests.length = 0;
    const again = context(ctx.db, site.fetch, LATER, result.cursor);
    expect(JSON.parse((await ingestRochesterPermits(again)).cursor as string).loaded).not.toHaveProperty(String(JAN_2018));
    expect(site.requests.filter((request) => request.startsWith('file '))).toEqual([`file ${JAN_2018}`]);
    expect(again.skips).toMatchObject({ skipped: 1 });
    expect(tooManySkipped(again.skips as Skips)).toBe(false);

    site.files[JAN_2018] = good;
    const fixed = await ingestRochesterPermits(context(ctx.db, site.fetch, LATER, result.cursor));
    expect(JSON.parse(fixed.cursor as string).loaded).toHaveProperty(String(JAN_2018));
  });

  it('counts a newly unreadable spreadsheet in full, however many loaded before, so a changed layout fails the run', async () => {
    const site = await fakeWebLink();
    site.files[JAN_2018] = await buildXlsx({ A1: 'Permit ID', B1: 'Issue Date', A2: 'R18-0001CB', B2: '43101' });
    const loaded = { [SEPT_2026]: '10/6/2026 9:00:02 AM' };
    const ctx = context(createTestDb(), site.fetch, LATER, JSON.stringify({ loaded }));
    const result = await ingestRochesterPermits(ctx);
    expect(ctx.skips).toMatchObject({ checked: 1, skipped: 1 });
    expect(tooManySkipped(ctx.skips as Skips)).toBe(true);
    expect(JSON.parse(result.cursor as string)).toEqual({ loaded, skipped: [String(JAN_2018)] });
  });

  it("never lets a spreadsheet read late overwrite a newer month's permit, contacts or people", async () => {
    const site = await fakeWebLink();
    const feb2018 = 1205;
    site.folders[YEAR_2018_ID].push(doc('2018.02 Detail Report Spreadsheet', feb2018, 'xlsx', '3/5/2018 1:00:00 PM'));
    const older = FIXTURE.olderDetailSheet;
    const withRow = (row: Cells) => buildXlsx(sheetCells(older, [{ ...older.rows[0], ...row }]), 0);
    site.files[feb2018] = await withRow({ M3: '7000', O3: 'FEB BUILDERS LLC' });
    site.files[JAN_2018] = await buildXlsx({ A1: 'Permit ID', B1: 'Issue Date', A2: 'R17-0004CB', B2: '43108' });
    const db = createTestDb();
    const first = await ingestRochesterPermits(context(db, site.fetch, NOW, null));
    expect(JSON.parse(first.cursor as string).loaded).not.toHaveProperty(String(JAN_2018));

    site.files[JAN_2018] = await withRow({ P3: 'JAN OWNER LLC' });
    const late = await ingestRochesterPermits(context(db, site.fetch, LATER, first.cursor));
    expect(late).toMatchObject({ done: true, rowsChanged: 0 });
    expect(JSON.parse(late.cursor as string).loaded).toHaveProperty(String(JAN_2018));
    expect(
      await rows(db, "SELECT contractor_name, valuation_cents, source_as_of, changed_at FROM permits WHERE permit_number = 'R17-0004CB'"),
    ).toEqual([{ contractor_name: 'FEB BUILDERS LLC', valuation_cents: 700_000, source_as_of: '2018-03-05', changed_at: NOW }]);
    expect(
      await rows(
        db,
        `SELECT c.role, c.name FROM permit_contacts c JOIN permits p ON p.id = c.permit_id WHERE p.permit_number = 'R17-0004CB'`,
      ),
    ).toEqual([{ role: 'contractor', name: 'FEB BUILDERS LLC' }]);
    expect(
      await rows(db, `SELECT i.name, i.role FROM people_index i JOIN permits p ON p.id = i.record_id WHERE p.permit_number = 'R17-0004CB'`),
    ).toEqual([{ name: 'FEB BUILDERS LLC', role: 'permit_contractor' }]);
  });

  it('loads each monthly spreadsheet from 2018, oldest first, with contacts and people_index rows', async () => {
    const db = createTestDb();
    const site = await fakeWebLink();
    const result = await ingestRochesterPermits(context(db, site.fetch, NOW, null));
    expect(result).toMatchObject({ done: true, rowsChanged: 4 });
    expect(JSON.parse(result.cursor as string)).toEqual({
      loaded: { [SEPT_2026]: '10/6/2026 9:00:02 AM', [JAN_2018]: '2/5/2018 1:00:00 PM' },
    });
    expect(site.requests).toEqual([
      `list ${ROOT_FOLDER_ID} 0`,
      `list ${ARCHIVE_ID} 0`,
      `list ${YEAR_2026_ID} 0`,
      `list ${YEAR_2018_ID} 0`,
      `file ${JAN_2018}`,
      `file ${SEPT_2026}`,
    ]);
    expect(
      await rows(db, 'SELECT permit_number, issued_on, source_as_of, contractor_name, address_norm FROM permits ORDER BY permit_number'),
    ).toEqual([
      {
        permit_number: 'R17-0004CB',
        issued_on: '2018-01-08',
        source_as_of: '2018-02-05',
        contractor_name: null,
        address_norm: '400 EXAMPLE AVE NW|ROCHESTER',
      },
      {
        permit_number: 'R25-0003CB',
        issued_on: '2026-09-01',
        source_as_of: '2026-10-06',
        contractor_name: null,
        address_norm: '300 TEST ST SE|ROCHESTER',
      },
      {
        permit_number: 'R26-0001CB',
        issued_on: '2026-09-17',
        source_as_of: '2026-10-06',
        contractor_name: 'EXAMPLE BUILDERS INC',
        address_norm: '100 EXAMPLE RD SW|ROCHESTER',
      },
      {
        permit_number: 'R26-0002RM',
        issued_on: '2026-09-28',
        source_as_of: '2026-10-06',
        contractor_name: 'SAMPLE HEATING LLC',
        address_norm: '200 SAMPLE DR NW|ROCHESTER',
      },
    ]);
    expect(
      await rows(
        db,
        `SELECT p.permit_number, c.role, c.role_raw, c.name, c.name_norm, c.address FROM permit_contacts c
         JOIN permits p ON p.id = c.permit_id ORDER BY p.permit_number, c.role`,
      ),
    ).toEqual([
      {
        permit_number: 'R25-0003CB',
        role: 'owner',
        role_raw: 'Owner',
        name: 'EXAMPLE HOSPITAL',
        name_norm: 'EXAMPLE HOSPITAL',
        address: '300 TEST ST SE, ROCHESTER, MN 55900',
      },
      {
        permit_number: 'R26-0001CB',
        role: 'contractor',
        role_raw: 'Contractor',
        name: 'EXAMPLE BUILDERS INC',
        name_norm: 'EXAMPLE BUILDERS',
        address: 'PAT SAMPLE, 1 EXAMPLE AVE, EXAMPLETOWN, MN 55000',
      },
      {
        permit_number: 'R26-0001CB',
        role: 'owner',
        role_raw: 'Owner',
        name: 'EXAMPLE HOLDINGS LLC',
        name_norm: 'EXAMPLE HOLDINGS',
        address: '100 EXAMPLE RD SW, ROCHESTER, MN 55900',
      },
      {
        permit_number: 'R26-0002RM',
        role: 'contractor',
        role_raw: 'Contractor',
        name: 'SAMPLE HEATING LLC',
        name_norm: 'SAMPLE HEATING',
        address: 'JORDAN EXAMPLE, PO BOX 1, EXAMPLEVILLE, MN 55001',
      },
      {
        permit_number: 'R26-0002RM',
        role: 'owner',
        role_raw: 'Owner',
        name: 'DOE, ALEX',
        name_norm: 'DOE ALEX',
        address: '200 SAMPLE DR NW, ROCHESTER, MN 55900',
      },
    ]);
    expect(
      await rows(
        db,
        `SELECT i.name, i.entity_kind, i.role, i.source_id, i.source_as_of, i.first_seen_at, i.shared_key FROM people_index i
         JOIN permits p ON p.id = i.record_id AND i.record_table = 'permits' ORDER BY p.permit_number, i.role`,
      ),
    ).toEqual([
      {
        name: 'EXAMPLE HOSPITAL',
        entity_kind: 'unknown',
        role: 'permit_owner',
        source_id: 'rochester-permits',
        source_as_of: '2026-10-06',
        first_seen_at: NOW,
        shared_key: null,
      },
      {
        name: 'EXAMPLE BUILDERS INC',
        entity_kind: 'business',
        role: 'permit_contractor',
        source_id: 'rochester-permits',
        source_as_of: '2026-10-06',
        first_seen_at: NOW,
        shared_key: null,
      },
      {
        name: 'EXAMPLE HOLDINGS LLC',
        entity_kind: 'business',
        role: 'permit_owner',
        source_id: 'rochester-permits',
        source_as_of: '2026-10-06',
        first_seen_at: NOW,
        shared_key: null,
      },
      {
        name: 'SAMPLE HEATING LLC',
        entity_kind: 'business',
        role: 'permit_contractor',
        source_id: 'rochester-permits',
        source_as_of: '2026-10-06',
        first_seen_at: NOW,
        shared_key: null,
      },
      {
        name: 'DOE, ALEX',
        entity_kind: 'unknown',
        role: 'permit_owner',
        source_id: 'rochester-permits',
        source_as_of: '2026-10-06',
        first_seen_at: NOW,
        shared_key: null,
      },
    ]);
  });

  it('skips unchanged files and reloads a file whose modified time moved', async () => {
    const db = createTestDb();
    const site = await fakeWebLink();
    const first = await ingestRochesterPermits(context(db, site.fetch, NOW, null));
    site.requests.length = 0;
    const again = await ingestRochesterPermits(context(db, site.fetch, LATER, first.cursor));
    expect(again).toEqual({ done: true, cursor: first.cursor, rowsChanged: 0 });
    expect(site.requests.every((request) => request.startsWith('list '))).toBe(true);

    const rows2026 = FIXTURE.detailSheet.rows.map((row) =>
      row.F6 === undefined ? row : { ...row, N6: '275000', Q6: 'NEW OWNER LLC\n100  EXAMPLE RD SW\nROCHESTER, MN 55900' },
    );
    site.files[SEPT_2026] = await buildXlsx(sheetCells(FIXTURE.detailSheet, rows2026));
    site.folders[YEAR_2026_ID] = [doc('2026.09 Detail Report Spreadsheet', SEPT_2026, 'xlsx', '11/2/2026 8:00:00 AM')];
    site.requests.length = 0;
    const reload = await ingestRochesterPermits(context(db, site.fetch, LATER, again.cursor));
    expect(reload).toMatchObject({ done: true, rowsChanged: 1 });
    expect(site.requests.filter((request) => request.startsWith('file '))).toEqual([`file ${SEPT_2026}`]);
    expect(await rows(db, 'SELECT permit_number, changed_at, source_as_of, valuation_cents FROM permits ORDER BY permit_number')).toEqual([
      { permit_number: 'R17-0004CB', changed_at: NOW, source_as_of: '2018-02-05', valuation_cents: 600000 },
      { permit_number: 'R25-0003CB', changed_at: NOW, source_as_of: '2026-11-02', valuation_cents: 120000000 },
      { permit_number: 'R26-0001CB', changed_at: LATER, source_as_of: '2026-11-02', valuation_cents: 27500000 },
      { permit_number: 'R26-0002RM', changed_at: NOW, source_as_of: '2026-11-02', valuation_cents: 800000 },
    ]);
    expect(
      await rows(
        db,
        `SELECT i.name, i.role, i.first_seen_at FROM people_index i JOIN permits p ON p.id = i.record_id
         WHERE p.permit_number = 'R26-0001CB' ORDER BY i.role`,
      ),
    ).toEqual([
      { name: 'EXAMPLE BUILDERS INC', role: 'permit_contractor', first_seen_at: LATER },
      { name: 'NEW OWNER LLC', role: 'permit_owner', first_seen_at: LATER },
    ]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM permit_contacts')).toEqual([{ n: 5 }]);
  });

  it('pauses mid-file when the budget runs out and resumes from the saved row', async () => {
    const db = createTestDb();
    const site = await fakeWebLink();
    const many = Array.from({ length: 150 }, (_, i) => ({
      [`F${6 + i}`]: `R26-${String(1000 + i)}RM`,
      [`G${6 + i}`]: '46266',
      [`I${6 + i}`]: `${i + 1} SW EXAMPLE RD, ROCHESTER, MN 55900`,
    }));
    site.files[SEPT_2026] = await buildXlsx(sheetCells(FIXTURE.detailSheet, many));
    const first = await ingestRochesterPermits(context(db, site.fetch, NOW, null, 2));
    expect(first).toMatchObject({ done: false, rowsChanged: 101 });
    expect(JSON.parse(first.cursor as string).pending).toMatchObject({ row: 100 });
    site.requests.length = 0;
    const second = await ingestRochesterPermits(context(db, site.fetch, NOW, first.cursor));
    expect(second).toMatchObject({ done: true, rowsChanged: 50 });
    expect(site.requests).toEqual([`file ${SEPT_2026}`]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM permits')).toEqual([{ n: 151 }]);
  });

  it('checkpoints after each stored chunk and file, so a run that fails later resumes at the failed file', async () => {
    const db = createTestDb();
    const site = await fakeWebLink();
    delete site.files[SEPT_2026];
    const checkpoints: string[] = [];
    const run = ingestRochesterPermits({ ...context(db, site.fetch, NOW, null), checkpoint: (cursor) => checkpoints.push(cursor) });
    await expect(run).rejects.toThrow('answered HTTP 404');
    const last = JSON.parse(checkpoints.at(-1) as string);
    expect(last.pending).toMatchObject({ row: 0 });
    expect(last.pending.queue.map((file: { entryId: number }) => file.entryId)).toEqual([SEPT_2026]);
    expect(Object.keys(last.loaded)).toEqual([String(JAN_2018)]);
    site.files[SEPT_2026] = await buildXlsx(sheetCells(FIXTURE.detailSheet, [{ F6: 'R26-0010RB', G6: '46266' }]));
    site.requests.length = 0;
    expect(await ingestRochesterPermits(context(db, site.fetch, NOW, checkpoints.at(-1) as string))).toMatchObject({ done: true });
    expect(site.requests.filter((request) => request.startsWith('file '))).toEqual([`file ${SEPT_2026}`]);
  });

  it('keeps a contact whose name normalizes to nothing out of people_index', async () => {
    const db = createTestDb();
    const site = await fakeWebLink();
    site.files[SEPT_2026] = await buildXlsx(sheetCells(FIXTURE.detailSheet, [{ F6: 'R26-0009RB', G6: '46266', Q6: '---' }]));
    await ingestRochesterPermits(context(db, site.fetch, NOW, null));
    expect(
      await rows(
        db,
        "SELECT c.role, c.name, c.name_norm FROM permit_contacts c JOIN permits p ON p.id = c.permit_id WHERE p.permit_number = 'R26-0009RB'",
      ),
    ).toEqual([{ role: 'owner', name: '---', name_norm: null }]);
    expect(await rows(db, 'SELECT COUNT(*) AS n FROM people_index')).toEqual([{ n: 0 }]);
  });

  it('pauses before the next file when the budget is spent', async () => {
    const db = createTestDb();
    const site = await fakeWebLink();
    const result = await ingestRochesterPermits(context(db, site.fetch, NOW, null, 0));
    expect(result).toMatchObject({ done: false, rowsChanged: 0 });
    expect(JSON.parse(result.cursor as string).pending.queue.map((file: { entryId: number }) => file.entryId)).toEqual([
      JAN_2018,
      SEPT_2026,
    ]);
    expect(site.requests.some((request) => request.startsWith('file '))).toBe(false);
  });

  it('pages through long folder listings', async () => {
    const db = createTestDb();
    const site = await fakeWebLink();
    site.folders[YEAR_2018_ID] = [
      ...Array.from({ length: 120 }, (_, i) => doc(`Scan ${i}`, 5000 + i, 'pdf', '2/5/2018 1:00:00 PM')),
      ...site.folders[YEAR_2018_ID],
    ];
    site.totals[ARCHIVE_ID] = 50;
    await ingestRochesterPermits(context(db, site.fetch, NOW, null));
    expect(site.requests).toContain(`list ${YEAR_2018_ID} 100`);
    expect(site.requests).toContain(`list ${ARCHIVE_ID} 100`);
    expect(site.requests).toContain(`file ${JAN_2018}`);
  });

  it('fails clearly when the folders or files cannot be read', async () => {
    const run = async (setup: (site: Awaited<ReturnType<typeof fakeWebLink>>) => void) => {
      const site = await fakeWebLink();
      setup(site);
      return ingestRochesterPermits(context(createTestDb(), site.fetch, NOW, null));
    };
    await expect(run((site) => (site.listing = () => new Response('down', { status: 503 })))).rejects.toThrow(
      `rochester-permits: folder ${ROOT_FOLDER_ID} listing answered HTTP 503`,
    );
    await expect(
      run((site) => (site.listing = () => Response.json({ data: { failed: true, errMsg: 'Access denied', results: [] } }))),
    ).rejects.toThrow(`rochester-permits: folder ${ROOT_FOLDER_ID} listing failed: Access denied`);
    await expect(run((site) => (site.listing = () => Response.json({})))).rejects.toThrow(
      `rochester-permits: folder ${ROOT_FOLDER_ID} listing failed: no results`,
    );
    await expect(
      run((site) => (site.listing = (id) => (id === ARCHIVE_ID ? Response.json({ data: { failed: false, errMsg: null } }) : undefined))),
    ).rejects.toThrow(`rochester-permits: folder ${ARCHIVE_ID} listing failed: no results`);
    await expect(run((site) => (site.folders[ROOT_FOLDER_ID] = [folder('2026', YEAR_2026_ID)]))).rejects.toThrow(
      'rochester-permits: the reports folder has no *Archive folder',
    );
    const undated = { ...doc('2018.02 Detail Report Spreadsheet', 1205, 'xlsx', ''), data: [] };
    await expect(run((site) => site.folders[YEAR_2018_ID].push(undated))).rejects.toThrow(
      'rochester-permits: 2018.02 Detail Report Spreadsheet has no modified date (got undefined)',
    );
    const odd = doc('2018.03 Detail Report Spreadsheet', 1206, 'xlsx', 'March 2018');
    await expect(run((site) => site.folders[YEAR_2018_ID].push(odd))).rejects.toThrow(
      'rochester-permits: 2018.03 Detail Report Spreadsheet has no modified date (got "March 2018")',
    );
    await expect(run((site) => delete site.files[SEPT_2026])).rejects.toThrow(
      'rochester-permits: 2026.09 Detail Report Spreadsheet answered HTTP 404',
    );
  });
});
