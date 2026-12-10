import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import {
  type EventRow,
  FIRST_PAGE_URL,
  portalDay,
  portalTime,
  SIGN_IN_URL,
  SOURCE_ID,
  saintPaulBids,
  solicitationType,
  summaryUrl,
  toListedEvent,
  toOpportunity,
} from '../src/ingest/saint-paul-bids.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

interface ListPage {
  dataViewSet: { data: EventRow[]; pagingInfo: { hasNext: boolean }; pagingUrls: { nextPageUrl?: string } };
}
const FIXTURE: { allEvents: ListPage[]; eventSummary: EventRow } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'saint-paul-bids.json'), 'utf8'),
);
const sample = <T>(name: string): T =>
  JSON.parse(readFileSync(join(import.meta.dirname, '..', 'samples', 'saint-paul-bids', name), 'utf8'));
const NOW = '2099-01-10T15:00:00Z';
const LATER = '2099-01-11T15:00:00Z';
const NEXT_URL = FIXTURE.allEvents[0].dataViewSet.pagingUrls.nextPageUrl as string;

// The portal: SSO sets the session cookie; without it every list and form answers an empty 200.
function fakePortal() {
  const state = {
    pages: [structuredClone(FIXTURE.allEvents[0]), structuredClone(FIXTURE.allEvents[1])],
    summary: structuredClone(FIXTURE.eventSummary),
    requests: [] as string[],
    summaryStatus: 200,
  };
  const fetch: SourceFetch = async (url, init) => {
    state.requests.push(url);
    if (url === SIGN_IN_URL) return new Response('', { headers: { 'Set-Cookie': 'INFORTAM=guest; Path=/' } });
    if (new Headers(init?.headers).get('Cookie') !== 'INFORTAM=guest') return new Response('');
    if (url === FIRST_PAGE_URL) return Response.json(state.pages[0]);
    if (url === NEXT_URL) return Response.json(state.pages[1]);
    if (url.includes('.XiSupplierPortalSummary')) {
      if (state.summaryStatus !== 200) return new Response('down', { status: state.summaryStatus });
      const event = /%2C(\d+)%29/.exec(url)?.[1];
      return Response.json({ ...state.summary, fields: { ...state.summary.fields, Description: { value: `Description of ${event}.` } } });
    }
    if (url.endsWith('&gone=1')) return new Response('gone', { status: 500 });
    if (url.endsWith('&empty=1')) return Response.json({ dataViewSet: {} });
    throw new Error(`unexpected fetch ${url}`);
  };
  return Object.assign(state, { fetch });
}

const eventFields = (portal: ReturnType<typeof fakePortal>, event: number) => {
  const row = portal.pages[0].dataViewSet.data.find((candidate) => candidate.fields.SourcingEvent?.value === event);
  if (row === undefined) throw new Error(`no event ${event} on page 1`);
  return row.fields;
};

function context(db: D1Database, fetch: SourceFetch, now: string, extra: Partial<IngestContext> = {}): IngestContext {
  return { db, fetch, now, cursor: null, firstLoad: true, budget: { deadline: Date.now() + 60_000, queriesLeft: 900 }, ...extra };
}

async function rows(db: D1Database) {
  const { results } = await db.prepare('SELECT * FROM opportunities ORDER BY source_record_id').all<Record<string, string | null>>();
  return results;
}

describe('saint-paul-bids mapping', () => {
  // samples/saint-paul-bids/all-events-list.json: real events from 2026-12-06.
  it('maps real list rows to opportunities', () => {
    const list = sample<ListPage>('all-events-list.json').dataViewSet.data.map(toListedEvent);
    const [rfi, awarded, cancelled] = [list[0], list[1], list[2]];
    expect(toOpportunity(rfi, null)).toEqual({
      agency_id: 'saint-paul-regional-water-services',
      department: 'SPRWS',
      title: 'RFI-SPRWS-DISPOSAL OF EXCAVATION SOILS FROM SPRWS YARD STOCK',
      description: null,
      solicitation_type: 'rfi',
      agency_number: '1788',
      status: 'open',
      status_raw: 'Open',
      posted_at: '2026-11-25',
      due_at: '2026-12-18T21:00:00Z',
      city_name: 'Saint Paul',
      county_fips: '27123',
      detail_url: null,
    });
    expect(toOpportunity(awarded, 'Text.')).toMatchObject({ status: 'awarded', status_raw: 'Awarded', description: 'Text.' });
    expect(toOpportunity(cancelled, null)).toMatchObject({ status: 'cancelled', solicitation_type: 'rfq' });
    expect(list.map((event) => toOpportunity(event, null).status)).toContain('closed');
  });

  it('reads portal dates, types and odd rows', () => {
    expect(portalDay('20261125')).toBe('2026-11-25');
    expect(portalDay(null)).toBeNull();
    expect(portalDay('soon')).toBeNull();
    expect(portalTime('2026121821000000')).toBe('2026-12-18T21:00:00Z');
    expect(portalTime('')).toBeNull();
    expect(
      ['REQUEST FOR BID', 'REQUEST FOR PROPOSALS', 'REQUEST FOR QUOTES', 'REQUEST FOR INFORMATION', 'SALE', null].map(solicitationType),
    ).toEqual(['bid', 'rfp', 'rfq', 'rfi', 'other', 'other']);
    // Live run, 2026-12-10: 20 REQUEST FOR QUALIFICATIONS events, three cancelled events dated 00000000,
    // and Company 3 (the Saint Paul Public Library, RFB-SPPL-...).
    expect(solicitationType('REQUEST FOR QUALIFICATIONS')).toBe('rfq');
    expect(portalDay('00000000')).toBeNull();
    const library = toListedEvent({
      fields: { Company: { value: 3 }, SourcingEvent: { value: 1717 }, Name: { value: 'RFB-SPPL-RONDO LIBRARY REMODEL' } },
    });
    expect(toOpportunity(library, null)).toMatchObject({ agency_id: 'saint-paul-public-library', department: 'SPPL' });
    const quote = toListedEvent({
      fields: { Company: { value: 1 }, SourcingEvent: { value: 1600 }, Name: { value: 'RFQU-PARKS-TOU GER XIONG MURAL' } },
    });
    expect(toOpportunity(quote, null).department).toBe('PARKS');
    const odd = toListedEvent({ fields: { Company: { value: 5 }, SourcingEvent: { value: 7 }, Name: { value: 'Lease of space' } } });
    expect(toOpportunity(odd, null)).toMatchObject({
      agency_id: 'saint-paul-company-5',
      department: null,
      status: 'unknown',
      posted_at: null,
      due_at: null,
    });
    expect(() => toListedEvent({ fields: { Company: { value: 1 }, Name: { value: 'No number' } } })).toThrow(
      `${SOURCE_ID}: an event row has no company, number or name`,
    );
  });

  it('builds the summary URL of one event', () => {
    expect(summaryUrl(1, 1786)).toBe(
      'https://sms-stpaul-prd.inforcloudsuite.com/fsm/SupplyManagementSupplier/form/SourcingEvent%5BByCompany%5D%281%2C1786%29.XiSupplierPortalSummary?pageop=load&pagesize=1&csk.SupplierGroup=CoSP',
    );
  });
});

describe('saint-paul-bids', () => {
  it('runs daily', () => {
    expect(saintPaulBids).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
  });

  it('signs in, reads every page on the first load, and reads open events from their summary', async () => {
    const db = createTestDb();
    const portal = fakePortal();
    expect(await saintPaulBids.run(context(db, portal.fetch, NOW))).toEqual({ done: true, cursor: null, rowsChanged: 5 });
    expect(portal.requests).toEqual([SIGN_IN_URL, FIRST_PAGE_URL, summaryUrl(1, 9901), NEXT_URL, summaryUrl(1, 9799)]);
    const stored = await rows(db);
    expect(stored.map((row) => [row.source_record_id, row.status, row.description])).toEqual([
      ['1-9799', 'open', 'Description of 9799.'],
      ['1-9800', 'awarded', null],
      ['1-9898', 'cancelled', null],
      ['1-9901', 'open', 'Description of 9901.'],
      ['8-9899', 'closed', null],
    ]);
    expect(stored[3]).toMatchObject({
      source_id: SOURCE_ID,
      agency_id: 'city-saint-paul',
      department: 'PW',
      first_seen_at: NOW,
      changed_at: NOW,
    });
  });

  it('keeps the description of an event that closes, and changes nothing on a rerun', async () => {
    const db = createTestDb();
    const portal = fakePortal();
    await saintPaulBids.run(context(db, portal.fetch, NOW));
    const open = eventFields(portal, 9901);
    open._op_DerivedStatusForSupplier_spc_translation_cp_ = { value: 'Pending Award' };
    portal.requests.length = 0;
    expect(await saintPaulBids.run(context(db, portal.fetch, LATER))).toEqual({ done: true, cursor: null, rowsChanged: 1 });
    expect(portal.requests).not.toContain(summaryUrl(1, 9901));
    expect((await rows(db)).find((row) => row.source_record_id === '1-9901')).toMatchObject({
      status: 'closed',
      description: 'Description of 9901.',
      changed_at: LATER,
    });
    expect(await saintPaulBids.run(context(db, portal.fetch, '2099-01-12T15:00:00Z'))).toEqual({
      done: true,
      cursor: null,
      rowsChanged: 0,
    });
  });

  // The list is sorted by company (8 SPRWS, 3 Library, then 1 City), so a page of old SPRWS events comes before
  // this year's City events (samples/saint-paul-bids/all-events-list.json): every run reads every page.
  it('reads every page on a daily run too, past a page of events opened years ago', async () => {
    const db = createTestDb();
    const portal = fakePortal();
    for (const row of portal.pages[0].dataViewSet.data) row.fields._op_OpenDate_spc_date_cp_ = { value: '20240808' };
    expect(await saintPaulBids.run(context(db, portal.fetch, '2099-12-01T15:00:00Z', { firstLoad: false }))).toMatchObject({ done: true });
    expect(portal.requests).toContain(NEXT_URL);
    expect(await rows(db)).toHaveLength(5);
  });

  it('stores nothing from an empty page', async () => {
    const db = createTestDb();
    const portal = fakePortal();
    portal.pages[1].dataViewSet.data = [];
    expect(await saintPaulBids.run(context(db, portal.fetch, NOW))).toMatchObject({ done: true });
    expect(await rows(db)).toHaveLength(3);
  });

  it('checkpoints the next page after each stored page, so a later failure resumes there', async () => {
    const portal = fakePortal();
    portal.summaryStatus = 500;
    eventFields(portal, 9901)._op_DerivedStatusForSupplier_spc_translation_cp_ = { value: 'Awarded' };
    const checkpoints: string[] = [];
    await expect(
      saintPaulBids.run(context(createTestDb(), portal.fetch, NOW, { checkpoint: (cursor) => checkpoints.push(cursor) })),
    ).rejects.toThrow('answered HTTP 500');
    expect(checkpoints).toEqual([JSON.stringify({ next: NEXT_URL })]);
  });

  it('pauses before a page when the budget is spent and resumes there', async () => {
    const db = createTestDb();
    const portal = fakePortal();
    const paused = await saintPaulBids.run(context(db, portal.fetch, NOW, { budget: { deadline: Date.now() + 60_000, queriesLeft: 2 } }));
    expect(paused).toEqual({ done: false, cursor: JSON.stringify({ next: NEXT_URL }), rowsChanged: 3 });
    portal.requests.length = 0;
    expect(await saintPaulBids.run(context(db, portal.fetch, NOW, { cursor: paused.cursor }))).toEqual({
      done: true,
      cursor: null,
      rowsChanged: 2,
    });
    expect(portal.requests).toEqual([SIGN_IN_URL, NEXT_URL, summaryUrl(1, 9799)]);
  });

  // A saved next-page URL the portal no longer answers must not be retried every six hours forever.
  it('starts over from the first page when the page it resumes at fails', async () => {
    const db = createTestDb();
    const portal = fakePortal();
    const stale = `${NEXT_URL}&gone=1`;
    expect(await saintPaulBids.run(context(db, portal.fetch, NOW, { cursor: JSON.stringify({ next: stale }) }))).toMatchObject({
      done: true,
    });
    expect(portal.requests.slice(0, 3)).toEqual([SIGN_IN_URL, stale, FIRST_PAGE_URL]);
    expect(await rows(db)).toHaveLength(5);
  });

  it('starts over too when the page it resumes at answers with no event list', async () => {
    const db = createTestDb();
    const portal = fakePortal();
    const stale = `${NEXT_URL}&empty=1`;
    expect(await saintPaulBids.run(context(db, portal.fetch, NOW, { cursor: JSON.stringify({ next: stale }) }))).toMatchObject({
      done: true,
    });
    expect(portal.requests.slice(0, 3)).toEqual([SIGN_IN_URL, stale, FIRST_PAGE_URL]);
    expect(await rows(db)).toHaveLength(5);
  });

  it('fails clearly when the sign-in, a page or a summary fails, or the session did not open', async () => {
    const down: SourceFetch = async () => new Response('down', { status: 503 });
    await expect(saintPaulBids.run(context(createTestDb(), down, NOW))).rejects.toThrow(
      `${SOURCE_ID}: the portal sign-in answered HTTP 503`,
    );
    const noSession: SourceFetch = async () => new Response('');
    await expect(saintPaulBids.run(context(createTestDb(), noSession, NOW))).rejects.toThrow(
      `${SOURCE_ID}: ${FIRST_PAGE_URL} answered an empty page; the portal session did not open`,
    );
    const portal = fakePortal();
    portal.summaryStatus = 500;
    await expect(saintPaulBids.run(context(createTestDb(), portal.fetch, NOW))).rejects.toThrow(`${summaryUrl(1, 9901)} answered HTTP 500`);
    const noList = fakePortal();
    noList.pages[0] = { dataViewSet: {} } as ListPage;
    await expect(saintPaulBids.run(context(createTestDb(), noList.fetch, NOW))).rejects.toThrow(`${FIRST_PAGE_URL} has no event list`);
  });
});
