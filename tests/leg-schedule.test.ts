import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import {
  calendarDay,
  DAYS_AHEAD,
  dayUrl,
  detailUrl,
  legSchedule,
  parseDay,
  parseDetail,
  SOURCE_ID,
  toMeeting,
} from '../src/ingest/leg-schedule.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

interface Fixture {
  html: { day: string; empty_day: string; details: Record<string, string> };
}

const FIXTURE: Fixture = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'leg-schedule.json'), 'utf8'));
const NOW = '2026-03-17T15:00:00Z';
const LATER = '2026-03-18T15:00:00Z';
const DAY = '2026-03-17';

function fakeSite() {
  const state = {
    day: FIXTURE.html.day,
    details: { ...FIXTURE.html.details },
    failUrl: null as string | null,
    requests: [] as string[],
  };
  const fetch: SourceFetch = async (url) => {
    state.requests.push(url);
    if (url === state.failUrl) return new Response('error', { status: 503 });
    if (url === dayUrl(DAY)) return new Response(state.day);
    if (url.startsWith('https://www.leg.mn.gov/cal?d1=')) return new Response(FIXTURE.html.empty_day);
    const id = new URL(url).searchParams.get('id');
    const detail = id === null ? undefined : state.details[id];
    if (url === detailUrl(id ?? '', DAY) && detail !== undefined) return new Response(detail);
    return new Response('not found', { status: 404 });
  };
  return Object.assign(state, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, now: string, cursor: string | null = null, queries = 900): IngestContext {
  return { db, fetch, now, cursor, firstLoad: false, budget: { deadline: Date.now() + 60_000, queriesLeft: queries } };
}

async function meetings(db: D1Database) {
  const { results } = await db
    .prepare('SELECT * FROM meetings ORDER BY source_record_id')
    .all<Record<string, string | null> & { id: number }>();
  return results;
}

async function bills(db: D1Database) {
  const { results } = await db
    .prepare('SELECT m.source_record_id, b.* FROM meeting_bills b JOIN meetings m ON m.id = b.meeting_id ORDER BY b.bill')
    .all<Record<string, unknown>>();
  return results;
}

describe('leg-schedule parsing', () => {
  it('lists each card with its chamber, committee, time divider and canceled flag', () => {
    expect(parseDay(FIXTURE.html.day)).toEqual([
      { id: 's_99003', chamber: 'senate', committee: 'Example Rules Committee', time: null, canceled: true },
      { id: 'h_99001', chamber: 'house', committee: 'Example Finance and Policy', time: '8:15 AM', canceled: false },
      { id: 's_99002', chamber: 'senate', committee: 'Example Education Committee', time: '8:30 AM', canceled: false },
      { id: 'c_9904', chamber: 'joint', committee: 'Example Joint Commission & Panel', time: 'Upon adjournment', canceled: false },
    ]);
    expect(parseDay(FIXTURE.html.empty_day)).toEqual([]);
    expect(parseDay('<html><body>Service unavailable</body></html>')).toBeNull();
  });

  it('reads a meeting detail: time, room, chair, agenda, media, permalink and bills', () => {
    const detail = parseDetail(FIXTURE.html.details.h_99001);
    expect(detail).toMatchObject({
      time: '8:15 AM',
      location: 'Capitol G3',
      chair: 'Rep. Example Chair',
      mediaUrl: 'https://www.lrl.mn.gov/media/file?mtgid=9990001',
      permalink: 'https://www.leg.mn.gov/cal?type=single&mtgid=h_99001&d1=3/17/2026',
      bills: [
        {
          bill: 'HF9901',
          sessionYear: 2025,
          author: 'Sample',
          title: 'Example bill on contractor reporting.',
          statusUrl: 'http://www.revisor.mn.gov/bills/bill.php?f=HF9901&b=house&y=2025&ssn=0',
        },
      ],
    });
    expect(detail.agenda).toBe('HF9901\n(Sample) Example bill on contractor reporting.\nPresentations on an example topic');
  });

  it('leaves missing detail fields null and builds the permalink from the id', () => {
    const detail = parseDetail(FIXTURE.html.details.c_9904);
    expect(detail).toEqual({
      time: null,
      location: 'State Office Building, Room 10',
      chair: null,
      agenda: null,
      mediaUrl: null,
      permalink: null,
      bills: [],
    });
    const listed = parseDay(FIXTURE.html.day)?.[3];
    if (listed === undefined) throw new Error('fixture day lost its joint meeting');
    expect(toMeeting(DAY, listed, detail)).toMatchObject({
      agency_id: 'state-legislature',
      chamber: 'joint',
      meeting_time_text: 'Upon adjournment',
      detail_url: 'https://www.leg.mn.gov/cal?type=single&mtgid=c_9904&d1=3/17/2026',
    });
  });

  // https://www.leg.mn.gov/cal_details?id=c_2347&type=day&d1=12/10/2026 as read on 2026-12-10: a joint commission
  // writes "Room:" and a bold "Agenda:" where House committees write "Location:" and an h4 heading.
  it('reads a joint commission page, its room and agenda', () => {
    const html = readFileSync(join(import.meta.dirname, '..', 'samples', 'leg-schedule', 'cal-details-c_2347.html'), 'utf8');
    const detail = parseDetail(html);
    expect(detail.location).toBe('G-3 State Capitol');
    expect(detail.agenda?.startsWith('Update from the Co-Chairs')).toBe(true);
    expect(detail.agenda).toContain('Adjourn');
    expect(detail.agenda).not.toContain('INTERPRETATION');
    expect(detail.permalink).toBe('https://www.leg.mn.gov/cal?type=single&mtgid=c_2347&d1=12/10/2026');
  });

  it('skips a card with no committee heading and a bill block with no bill row', () => {
    const day = `<a id="calendar_anchor"></a><div class='card border-dark house_item cal_item' id='h_1'>
      <div class='card-header'><span class='float-right'>House</span></div></div>`;
    expect(parseDay(day)).toEqual([]);
    expect(parseDetail("<h4>Bills Added</h4><div class='border rounded mb-2'><div class='row'>No bills</div></div>").bills).toEqual([]);
  });

  it('keeps a bill with no session year in its link and no revisor status link', () => {
    const block = `<div class='border rounded mb-2 p-2 cal-mouseover'><div class='row'>
      <div class='col-md-2 cal_open_bill '><a href='https://www.senate.mn/bills/example?bill=SF1' >SF1</a></div>
      <div class='col-md-2 cal_open_bill '>Example</div>
      <div class='col-md-8 cal_open_bill '>Example title.</div></div></div>`;
    expect(parseDetail(block).bills).toEqual([
      { bill: 'SF1', sessionYear: null, author: 'Example', title: 'Example title.', statusUrl: null },
    ]);
  });

  it('reads empty cells as null: time divider, committee heading, bill author and title', () => {
    const day = `<a id="calendar_anchor"></a><div class='time_divider bg-light'> </div><div class='card border-dark comm_item cal_item' id='c_1'>
      <div class='card-header'><h3> </h3></div></div>`;
    expect(parseDay(day)).toEqual([{ id: 'c_1', chamber: 'joint', committee: null, time: null, canceled: false }]);
    const block = `<div class='border rounded mb-2 p-2 cal-mouseover'><div class='row'>
      <div class='col-md-2 cal_open_bill '><a href='https://example.org/?session_year=2025' >HF1</a></div>
      <div class='col-md-2 cal_open_bill '> <!-- begin column --> </div>
      <div class='col-md-8 cal_open_bill '></div></div></div>`;
    expect(parseDetail(block).bills).toEqual([{ bill: 'HF1', sessionYear: 2025, author: null, title: null, statusUrl: null }]);
  });

  it('writes dates the way the calendar takes them', () => {
    expect(calendarDay('2026-03-07')).toBe('3/7/2026');
    expect(detailUrl('h_1', '2026-03-07')).toBe('https://www.leg.mn.gov/cal_details?id=h_1&type=day&d1=3/7/2026&d2=&format=&guid=');
  });
});

describe('leg-schedule ingestion', () => {
  it('stores every listed meeting and its bills for today and the next 14 days, skipping canceled ones', async () => {
    const db = createTestDb();
    const site = fakeSite();
    const result = await legSchedule.run(context(db, site.fetch, NOW));
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 3 });
    expect(site.requests.filter((url) => url.includes('/cal?d1='))).toHaveLength(DAYS_AHEAD + 1);
    expect(site.requests.at(-1)).toBe(dayUrl('2026-03-31'));
    const rows = await meetings(db);
    expect(rows.map((row) => row.source_record_id)).toEqual(['c_9904', 'h_99001', 's_99002']);
    expect(rows[1]).toMatchObject({
      source_id: SOURCE_ID,
      agency_id: 'state-legislature',
      body: 'Example Finance and Policy',
      title: 'Example Finance and Policy',
      chamber: 'house',
      meeting_date: DAY,
      meeting_time_text: '8:15 AM',
      location: 'Capitol G3',
      chair: 'Rep. Example Chair',
      media_url: 'https://www.lrl.mn.gov/media/file?mtgid=9990001',
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
    });
    expect(await bills(db)).toEqual([
      expect.objectContaining({ source_record_id: 'h_99001', bill: 'HF9901', session_year: 2025, author: 'Sample' }),
      expect.objectContaining({
        source_record_id: 's_99002',
        bill: 'SF9902',
        session_year: 2025,
        status_url: 'http://www.revisor.mn.gov/bills/bill.php?f=SF9902&b=senate&y=2025&ssn=0',
      }),
    ]);
  });

  it('changes nothing on a rerun of the same pages', async () => {
    const db = createTestDb();
    const site = fakeSite();
    await legSchedule.run(context(db, site.fetch, NOW));
    const result = await legSchedule.run(context(db, site.fetch, '2026-03-17T18:00:00Z'));
    expect(result.rowsChanged).toBe(0);
    expect((await meetings(db)).every((row) => row.changed_at === NOW)).toBe(true);
    expect(await bills(db)).toHaveLength(2);
  });

  it('replaces a changed meeting and its bills, and removes a meeting canceled or dropped from its day', async () => {
    const db = createTestDb();
    const site = fakeSite();
    await legSchedule.run(context(db, site.fetch, NOW));
    site.details.h_99001 = site.details.h_99001.replace(
      /<h4>Bills Added<\/h4>[\s\S]*?<div class='cal_house_docs'>/,
      "<div class='cal_house_docs'>",
    );
    site.day = site.day
      .replace('<h3>Example Education Committee</h3>', "<h3>Example Education Committee</h3> <span class='text-danger'>Canceled</span>")
      .replace(/<div class='time_divider bg-light'>Upon adjournment<\/div>[\s\S]*?<\/body>/, '</body>');
    const later = '2026-03-17T18:00:00Z';
    const result = await legSchedule.run(context(db, site.fetch, later));
    expect(result.rowsChanged).toBe(3);
    const rows = await meetings(db);
    expect(rows.find((row) => row.source_record_id === 'h_99001')).toMatchObject({ changed_at: later, removed_at: null });
    expect(rows.find((row) => row.source_record_id === 's_99002')?.removed_at).toBe(later);
    expect(rows.find((row) => row.source_record_id === 'c_9904')?.removed_at).toBe(later);
    expect((await bills(db)).map((row) => row.bill)).toEqual(['SF9902']);
  });

  it('stops when the budget runs out and resumes from the cursor day', async () => {
    const db = createTestDb();
    const site = fakeSite();
    const first = await legSchedule.run(context(db, site.fetch, NOW, null, 2));
    expect(first).toEqual({ done: false, cursor: '2026-03-18', rowsChanged: 3 });
    site.requests.length = 0;
    const second = await legSchedule.run(context(db, site.fetch, NOW, first.cursor));
    expect(second.done).toBe(true);
    expect(site.requests[0]).toBe(dayUrl('2026-03-18'));
    expect(site.requests).toHaveLength(DAYS_AHEAD);
  });

  it('starts from today when the cursor is from a past window', async () => {
    const db = createTestDb();
    const site = fakeSite();
    await legSchedule.run(context(db, site.fetch, LATER, '2026-03-17'));
    expect(site.requests[0]).toBe(dayUrl('2026-03-18'));
  });

  it('fails the run on an HTTP error instead of storing a partial day', async () => {
    const db = createTestDb();
    const site = fakeSite();
    site.failUrl = detailUrl('s_99002', DAY);
    await expect(legSchedule.run(context(db, site.fetch, NOW))).rejects.toThrow(`${SOURCE_ID}: ${site.failUrl} answered HTTP 503`);
    expect(await meetings(db)).toEqual([]);
  });

  it('refuses a day answer that is not a calendar page and keeps its stored meetings', async () => {
    const db = createTestDb();
    const site = fakeSite();
    await legSchedule.run(context(db, site.fetch, NOW));
    site.day = '<html><body>Down for maintenance</body></html>';
    await expect(legSchedule.run(context(db, site.fetch, '2026-03-17T18:00:00Z'))).rejects.toThrow('is not a calendar page');
    expect((await meetings(db)).every((row) => row.removed_at === null)).toBe(true);
  });
});
