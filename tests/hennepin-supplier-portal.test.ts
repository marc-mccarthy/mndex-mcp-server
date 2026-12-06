import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import {
  hennepinSupplierPortal,
  LIST_URL,
  type ListRow,
  parseDetail,
  parseListPage,
  portalTimeToIso,
  SOURCE_ID,
  solicitationType,
  status,
} from '../src/ingest/hennepin-supplier-portal.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

type Fields = Record<string, string>;

const FIXTURE = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'hennepin-supplier-portal.json'), 'utf8'));
const NOW = '2026-12-06T15:00:00Z';
const NEXT_DAY = '2026-12-07T15:00:00Z';
const SID = 'abc+def=';
const DETAIL_PREFIX =
  'https://supplier.hennepin.us/psc/fprd/SUPPLIER/ERP/c/AUC_MANAGE_BIDS.AUC_RESP_INQ_DTL.GBL?Page=AUC_RESP_INQ_DTL&Action=U';

const value = (id: string, text: string) => `<span class='ps_box-value'   id='${id}' >${text}</span>`;

// Same markup as the live PeopleSoft grid: hidden state fields, then one span per cell with a `$<row>` suffix.
function listHtml(events: Fields[], stateNum: number): string {
  const rows = events
    .map((event, n) =>
      Object.entries(event)
        .map(([name, text]) => value(`${name}$${n}`, text))
        .join('\n'),
    )
    .join('\n');
  return `<input type='hidden' name='ICStateNum' id='ICStateNum' value='${stateNum}' />
<input type='hidden' name='ICSID' id='ICSID' value='${SID}' />\n${rows}`;
}

function detailHtml(detail: Fields): string {
  return Object.entries(detail)
    .filter(([, text]) => typeof text === 'string')
    .map(([name, text]) => value(`${name}$0`, text))
    .join('\n');
}

function detailFor(event: Fields): Fields {
  const base = structuredClone(FIXTURE.event_detail) as Fields;
  if (event.SCP_PUB_AUC_VW_AUC_ID === base.SCP_P_AUCDTL_VW_AUC_ID) return base;
  return {
    ...base,
    SCP_P_AUCDTL_VW_AUC_ID: event.SCP_PUB_AUC_VW_AUC_ID,
    SCP_P_AUCDTL_VW_AUC_NAME: event.SCP_PUB_AUC_VW_AUC_NAME,
    SCP_P_AUCDTL_VW_DESCRLONG: 'INVITATION FOR BIDS: Example network equipment.<br /><br />RESPONSES DUE:&nbsp;December 22',
    SCP_P_AUCDTL_VW_NAME1: 'Lee Example',
    SCP_P_AUCDTL_VW_SCP_STRT_DATE_CHAR: event.SCP_COSP_WK_FL_SCP_STRT_DATE_CHAR,
    SCP_P_AUCDTL_VW_SCP_END_DATE_CHAR: event.SCP_COSP_WK_FL_SCP_END_DATE_CHAR,
    SCP_P_AUCDTL_VW_AUC_VERSION: '2',
  };
}

// The portal answers a cookie-less GET with a 302 that sets the session cookie, and accepts a row POST only with the current state.
function fakePortal() {
  const state = {
    events: structuredClone(FIXTURE.open_events) as Fields[],
    details: new Map<string, Fields>(),
    stateNum: 0,
    listStatus: 200,
    detailStatus: 200,
    dropAfterFirstList: false,
    shown: [] as Fields[],
    requests: [] as string[],
  };
  const fetch: SourceFetch = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    state.requests.push(`${method} ${url}`);
    const cookie = new Headers(init.headers).get('Cookie');
    if (cookie === null) {
      return new Response('moved', {
        status: 302,
        headers: { Location: `${LIST_URL}?&`, 'Set-Cookie': 'nothing-PORTAL-PSJSESSIONID=s1; domain=.hennepin.us; path=/' },
      });
    }
    if (cookie !== 'nothing-PORTAL-PSJSESSIONID=s1') throw new Error(`unexpected cookie ${cookie}`);
    if (method === 'GET') {
      if (!url.startsWith(LIST_URL)) throw new Error(`unexpected request ${url}`);
      if (state.listStatus !== 200) return new Response('error', { status: state.listStatus });
      state.stateNum += 1;
      state.shown = structuredClone(state.events);
      if (state.dropAfterFirstList) {
        state.events.pop();
        state.dropAfterFirstList = false;
      }
      return new Response(listHtml(state.shown, state.stateNum));
    }
    const form = new URLSearchParams(String(init.body));
    if (form.get('ICStateNum') !== String(state.stateNum) || form.get('ICSID') !== SID) throw new Error(`stale state ${form}`);
    if (state.detailStatus !== 200) return new Response('error', { status: state.detailStatus });
    const index = Number(/^SCP_COSP_WK_FL_DESCR\$(\d+)$/.exec(form.get('ICAction') ?? '')?.[1]);
    state.stateNum += 1;
    const event = state.shown[index];
    return new Response(detailHtml(state.details.get(event.SCP_PUB_AUC_VW_AUC_ID) ?? detailFor(event)));
  };
  return Object.assign(state, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, now: string, queries = 900): IngestContext {
  return { db, fetch, now, cursor: null, firstLoad: true, budget: { deadline: Date.now() + 60_000, queriesLeft: queries } };
}

async function opportunity(db: D1Database, id: string) {
  return db.prepare('SELECT * FROM opportunities WHERE source_record_id = ?').bind(id).first<Record<string, unknown>>();
}

async function firstLoad() {
  const db = createTestDb();
  const portal = fakePortal();
  const result = await hennepinSupplierPortal.run(context(db, portal.fetch, NOW));
  return { db, portal, result };
}

const ROW: ListRow = { id: 'NFB9900001', name: 'List Name', category: 'General Services', start: null, end: '12/15/2026 02:00 PM CST' };

describe('hennepin-supplier-portal', () => {
  it('stores each open event with its detail, reading the list again before each detail POST', async () => {
    const { db, portal, result } = await firstLoad();
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 2 });
    expect(portal.requests).toEqual([`GET ${LIST_URL}`, `GET ${LIST_URL}?&`, `POST ${LIST_URL}`, `GET ${LIST_URL}`, `POST ${LIST_URL}`]);
    expect(await opportunity(db, 'NFB9900001')).toMatchObject({
      source_id: SOURCE_ID,
      fetched_at: NOW,
      source_as_of: null,
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
      agency_id: 'county-hennepin',
      department: null,
      title: 'Example Facility Roof Maintenance Services',
      description: 'INVITATION FOR BIDS: Example roof maintenance. SUBMIT QUESTIONS TO: pat.example@example.gov',
      solicitation_type: 'bid',
      category: 'General Services',
      agency_number: 'NFB9900001',
      status: 'open',
      status_raw: 'Posted',
      posted_at: '2026-11-03T14:00:00Z',
      due_at: '2026-12-15T20:00:00Z',
      due_text: null,
      city_name: null,
      county_fips: '27053',
      contact: 'Pat Example',
      detail_url: `${DETAIL_PREFIX}&AUC_ID=NFB9900001&AUC_ROUND=1&AUC_VERSION=1&BIDDER_ID=9999999999&BIDDER_LOC=1&BIDDER_SETID=HNCTY&BIDDER_TYPE=B&BUSINESS_UNIT=HNCTY`,
      documents: null,
    });
    expect(await opportunity(db, 'CFB9900002')).toMatchObject({
      title: 'Example Network Equipment',
      description: 'INVITATION FOR BIDS: Example network equipment.\nRESPONSES DUE: December 22',
      category: 'Commodities/Goods',
      contact: 'Lee Example',
      due_at: '2026-12-22T20:00:00Z',
      detail_url: expect.stringContaining('&AUC_ID=CFB9900002&AUC_ROUND=1&AUC_VERSION=2&'),
    });
  });

  it('registers a daily source', () => {
    expect(hennepinSupplierPortal).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
  });

  it('changes nothing on a rerun of the same events', async () => {
    const { db, portal } = await firstLoad();
    const result = await hennepinSupplierPortal.run(context(db, portal.fetch, NEXT_DAY));
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect(await opportunity(db, 'NFB9900001')).toMatchObject({ fetched_at: NEXT_DAY, changed_at: NOW });
  });

  it('records a status change, a passed deadline, and an event that leaves the list, then returns', async () => {
    const { db, portal } = await firstLoad();
    portal.details.set('NFB9900001', { ...detailFor(portal.events[0]), SCP_P_AUCDTL_VW_AUC_STATUS: 'Cancelled' });
    const dropped = portal.events.pop() as Fields;
    expect((await hennepinSupplierPortal.run(context(db, portal.fetch, '2026-12-23T00:00:00Z'))).rowsChanged).toBe(2);
    expect(await opportunity(db, 'NFB9900001')).toMatchObject({ status: 'cancelled', status_raw: 'Cancelled' });
    expect(await opportunity(db, 'CFB9900002')).toMatchObject({ removed_at: '2026-12-23T00:00:00Z', status: 'open' });
    portal.events.push(dropped);
    await hennepinSupplierPortal.run(context(db, portal.fetch, '2026-12-24T00:00:00Z'));
    expect(await opportunity(db, 'CFB9900002')).toMatchObject({ removed_at: null, status: 'closed', changed_at: '2026-12-24T00:00:00Z' });
  });

  it('skips an event that leaves the list during the run', async () => {
    const db = createTestDb();
    const portal = fakePortal();
    portal.dropAfterFirstList = true;
    const result = await hennepinSupplierPortal.run(context(db, portal.fetch, NOW));
    expect(result.rowsChanged).toBe(1);
    expect(await opportunity(db, 'NFB9900001')).toMatchObject({ agency_number: 'NFB9900001' });
    expect(await opportunity(db, 'CFB9900002')).toBeNull();
  });

  it('reads the list grid and its page state', () => {
    const page = parseListPage(listHtml([{ SCP_PUB_AUC_VW_AUC_ID: 'GFP9900005' }], 4));
    expect(page).toEqual({
      stateNum: '4',
      sid: SID,
      rows: [{ id: 'GFP9900005', name: 'GFP9900005', category: null, start: null, end: null }],
    });
    expect(() => parseListPage('<html>You must have cookies enabled</html>')).toThrow('has no ICStateNum or ICSID');
  });

  it('falls back to the list row when the detail lacks a field, and keeps an unreadable end date as text', () => {
    const html = detailHtml({ SCP_P_AUCDTL_VW_AUC_ID: 'NFB9900001' });
    expect(parseDetail(html, { ...ROW, end: 'TBD' }, NOW)).toMatchObject({
      title: 'List Name',
      description: null,
      status: 'unknown',
      status_raw: null,
      posted_at: null,
      due_at: null,
      due_text: 'TBD',
      contact: null,
      detail_url: expect.stringContaining('&AUC_ROUND=1&AUC_VERSION=1&'),
    });
    expect(parseDetail(html, { ...ROW, end: null }, NOW)).toMatchObject({ due_at: null, due_text: null });
    expect(parseDetail(html, ROW, NOW)).toMatchObject({ due_at: '2026-12-15T20:00:00Z', due_text: null });
  });

  it('refuses a detail page for another event', () => {
    expect(() => parseDetail(detailHtml({ SCP_P_AUCDTL_VW_AUC_ID: 'CFB9900002' }), ROW, NOW)).toThrow(
      'asked for event NFB9900001 but the detail page shows CFB9900002',
    );
    expect(() => parseDetail('', ROW, NOW)).toThrow('asked for event NFB9900001 but the detail page shows no event');
  });

  it('maps statuses, types and portal times', () => {
    expect(['Posted', 'Awarded', 'Cancelled', 'Not Awarded', 'Pending Award', 'Draft', null].map((raw) => status(raw, null, NOW))).toEqual([
      'open',
      'awarded',
      'cancelled',
      'closed',
      'closed',
      'unknown',
      'unknown',
    ]);
    expect(status('Posted', '2026-12-06T14:59:59Z', NOW)).toBe('closed');
    expect(status('Posted', NOW, NOW)).toBe('open');
    expect(['PFP0000558', 'NFB0000416', 'CFB0000381', 'GFP0000158'].map(solicitationType)).toEqual(['rfp', 'bid', 'bid', 'other']);
    expect(portalTimeToIso('07/01/2026 08:00 AM CDT')).toBe('2026-07-01T13:00:00Z');
    expect(portalTimeToIso('12/09/2026 03:00 PM CST')).toBe('2026-12-09T21:00:00Z');
    expect(portalTimeToIso(null)).toBeNull();
  });

  it('refuses an empty list and HTTP errors', async () => {
    const portal = fakePortal();
    portal.events = [];
    await expect(hennepinSupplierPortal.run(context(createTestDb(), portal.fetch, NOW))).rejects.toThrow(
      'the open events list is empty; refusing to mark every event removed',
    );
    const down = fakePortal();
    down.listStatus = 503;
    await expect(hennepinSupplierPortal.run(context(createTestDb(), down.fetch, NOW))).rejects.toThrow(`${LIST_URL} answered HTTP 503`);
    const detailDown = fakePortal();
    detailDown.detailStatus = 500;
    await expect(hennepinSupplierPortal.run(context(createTestDb(), detailDown.fetch, NOW))).rejects.toThrow(
      'the NFB9900001 detail POST answered HTTP 500',
    );
  });

  it('waits for budget before reading anything', async () => {
    const portal = fakePortal();
    expect(await hennepinSupplierPortal.run(context(createTestDb(), portal.fetch, NOW, 0))).toEqual({
      done: false,
      cursor: null,
      rowsChanged: 0,
    });
    expect(portal.requests).toEqual([]);
  });
});
