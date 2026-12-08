import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { civicplusAgendas, pageUrl, parseAgendaCenter, SITES, SOURCE_ID, toMeeting } from '../src/ingest/civicplus-agendas.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

interface Fixture {
  html: { agenda_center: string; empty_agenda_center: string };
}

const FIXTURE: Fixture = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'civicplus-agendas.json'), 'utf8'));
const NOW = '2026-12-07T15:00:00Z';
const LATER = '2026-12-08T15:00:00Z';
const HOST = 'www.washingtoncountymn.gov';

function fakeSites() {
  const state = { page: FIXTURE.html.agenda_center, failUrl: null as string | null, requests: [] as string[] };
  const fetch: SourceFetch = async (url) => {
    state.requests.push(url);
    if (url === state.failUrl) return new Response('error', { status: 503 });
    if (url === pageUrl(SITES[0])) return new Response(state.page);
    return new Response(FIXTURE.html.empty_agenda_center);
  };
  return Object.assign(state, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, now: string, cursor: string | null = null, queries = 900): IngestContext {
  return { db, fetch, now, cursor, firstLoad: false, budget: { deadline: Date.now() + 60_000, queriesLeft: queries } };
}

async function meetings(db: D1Database) {
  const { results } = await db.prepare('SELECT * FROM meetings ORDER BY source_record_id').all<Record<string, string | null>>();
  return results;
}

describe('civicplus-agendas parsing', () => {
  it('reads every category in both layouts with its displayed year and rows', () => {
    const page = parseAgendaCenter(FIXTURE.html.agenda_center);
    expect(page?.scopes).toEqual([
      'Library Board Agendas & Minutes|2026',
      'Board of Commissioners|2026',
      'Senior Center Advisory Board|2025',
    ]);
    expect(page?.rows).toEqual([
      {
        id: '9899',
        body: 'Library Board Agendas & Minutes',
        meetingDate: '2026-11-23',
        title: 'Library Board Regular Meeting (PDF)',
        note: null,
        agendaHref: '/AgendaCenter/ViewFile/Agenda/_11232026-9899',
        minutesHref: null,
      },
      {
        id: '9901',
        body: 'Board of Commissioners',
        meetingDate: '2026-12-01',
        title: 'Agenda',
        note: 'Amended Nov 24, 2026 3:05 PM',
        agendaHref: '/AgendaCenter/ViewFile/Agenda/_12012026-9901',
        minutesHref: null,
      },
      {
        id: '9900',
        body: 'Board of Commissioners',
        meetingDate: '2026-11-17',
        title: 'Full Meeting Packet',
        note: null,
        agendaHref: '/AgendaCenter/ViewFile/Agenda/_11172026-9900',
        minutesHref: '/AgendaCenter/ViewFile/Minutes/_11172026-9900',
      },
      {
        id: '42',
        body: 'Senior Center Advisory Board',
        meetingDate: '2025-05-22',
        title: 'Advisory Board Meeting',
        note: 'Posted Jul 8, 2025 10:02 AM',
        agendaHref: '/AgendaCenter/ViewFile/Agenda/_05222025-42',
        minutesHref: null,
      },
    ]);
    expect(parseAgendaCenter(FIXTURE.html.empty_agenda_center)).toEqual({ rows: [], scopes: [] });
    expect(parseAgendaCenter('<html><body>Service unavailable</body></html>')).toBeNull();
  });

  it('refuses a row or category it cannot read', () => {
    const badRow = FIXTURE.html.agenda_center.replace('<h3 class="noMargin" id="_11232026-9899">', '<h3>');
    expect(() => parseAgendaCenter(badRow)).toThrow('agenda row has an unknown layout');
    const noTable = FIXTURE.html.agenda_center.replace('<table id="table7">', '<table>');
    expect(() => parseAgendaCenter(noTable)).toThrow('category 7 has no name, year list or table');
    const noYear = FIXTURE.html.agenda_center.replace("changeYear(2026, 3,'a0')", "changeYear(2026, 30,'a0')");
    expect(() => parseAgendaCenter(noYear)).toThrow('category 3 has no name, year list or table');
    const noName = FIXTURE.html.agenda_center.replace('>Board of Commissioners</h2>', '> </h2>');
    expect(() => parseAgendaCenter(noName)).toThrow('category 3 has no name, year list or table');
  });

  it('maps a row to a meeting with absolute links and the site place', () => {
    const page = parseAgendaCenter(FIXTURE.html.agenda_center);
    expect(toMeeting(SITES[2], page?.rows[2] as never)).toEqual({
      agency_id: 'city-maple-grove',
      body: 'Board of Commissioners',
      meeting_date: '2026-11-17',
      title: 'Full Meeting Packet',
      agenda_url: 'https://www.maplegrovemn.gov/AgendaCenter/ViewFile/Agenda/_11172026-9900',
      minutes_url: 'https://www.maplegrovemn.gov/AgendaCenter/ViewFile/Minutes/_11172026-9900',
      county_fips: '27053',
      city_name: 'Maple Grove',
    });
  });
});

describe('civicplus-agendas ingestion', () => {
  it('stores each site page, reads every site, and a rerun changes nothing', async () => {
    const db = await createTestDb();
    const site = fakeSites();
    expect(await civicplusAgendas.run(context(db, site.fetch, NOW))).toEqual({ done: true, cursor: null, rowsChanged: 4 });
    expect(site.requests).toEqual(SITES.map(pageUrl));
    const rows = await meetings(db);
    expect(rows.map((row) => row.source_record_id)).toEqual([`${HOST}/42`, `${HOST}/9899`, `${HOST}/9900`, `${HOST}/9901`]);
    expect(rows[2]).toMatchObject({
      source_id: SOURCE_ID,
      agency_id: 'county-washington',
      body: 'Board of Commissioners',
      chamber: null,
      meeting_date: '2026-11-17',
      title: 'Full Meeting Packet',
      agenda_url: `https://${HOST}/AgendaCenter/ViewFile/Agenda/_11172026-9900`,
      minutes_url: `https://${HOST}/AgendaCenter/ViewFile/Minutes/_11172026-9900`,
      county_fips: '27163',
      city_name: null,
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
    });
    expect(await civicplusAgendas.run(context(db, site.fetch, LATER))).toEqual({ done: true, cursor: null, rowsChanged: 0 });
    expect((await meetings(db)).every((row) => row.changed_at === NOW && row.fetched_at === LATER)).toBe(true);
  });

  it('marks changed when minutes arrive or the agenda is amended', async () => {
    const db = await createTestDb();
    const site = fakeSites();
    await civicplusAgendas.run(context(db, site.fetch, NOW));
    site.page = FIXTURE.html.agenda_center
      .replace(
        '<td class="minutes"></td>',
        '<td class="minutes"><a href="/AgendaCenter/ViewFile/Minutes/_11232026-9899" target="_blank"></a></td>',
      )
      .replace('Amended <abbr title="November">Nov</abbr> 24, 2026 3:05 PM', 'Amended <abbr title="November">Nov</abbr> 30, 2026 9:00 AM');
    expect(await civicplusAgendas.run(context(db, site.fetch, LATER))).toEqual({ done: true, cursor: null, rowsChanged: 2 });
    const rows = await meetings(db);
    expect(rows.filter((row) => row.changed_at === LATER).map((row) => row.source_record_id)).toEqual([`${HOST}/9899`, `${HOST}/9901`]);
    expect(rows[1].minutes_url).toBe(`https://${HOST}/AgendaCenter/ViewFile/Minutes/_11232026-9899`);
  });

  it('removes a row gone from its category and shown year only, and restores it when it comes back', async () => {
    const db = await createTestDb();
    const site = fakeSites();
    await civicplusAgendas.run(context(db, site.fetch, NOW));
    await db
      .prepare(
        `INSERT INTO meetings (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at, body, meeting_date)
        VALUES (?1, ?2, ?3, 'h', ?3, ?3, 'Board of Commissioners', '2025-12-02')`,
      )
      .bind(SOURCE_ID, `${HOST}/9000`, NOW)
      .run();
    const page = FIXTURE.html.agenda_center;
    site.page =
      page.slice(0, page.indexOf('<tr id="row9900abc"')) +
      page.slice(page.indexOf('</tbody></table></div></span>\n</div>\n<div class="listing listingCollapse noHeader" id="cat9">'));
    expect(await civicplusAgendas.run(context(db, site.fetch, LATER))).toEqual({ done: true, cursor: null, rowsChanged: 1 });
    const removed = (await meetings(db)).filter((row) => row.removed_at !== null).map((row) => row.source_record_id);
    expect(removed).toEqual([`${HOST}/9900`]);
    site.page = page;
    await civicplusAgendas.run(context(db, site.fetch, LATER));
    expect((await meetings(db)).every((row) => row.removed_at === null)).toBe(true);
  });

  it('fails on an HTTP error or a page that is not an Agenda Center, removing nothing', async () => {
    const db = await createTestDb();
    const site = fakeSites();
    await civicplusAgendas.run(context(db, site.fetch, NOW));
    site.failUrl = pageUrl(SITES[0]);
    await expect(civicplusAgendas.run(context(db, site.fetch, LATER))).rejects.toThrow(
      `civicplus-agendas: ${pageUrl(SITES[0])} answered HTTP 503`,
    );
    site.failUrl = null;
    site.page = '<html><body>Service unavailable</body></html>';
    await expect(civicplusAgendas.run(context(db, site.fetch, LATER))).rejects.toThrow('is not an Agenda Center page');
    expect((await meetings(db)).every((row) => row.removed_at === null)).toBe(true);
  });

  it('pauses at the next site when the budget runs out and resumes from it', async () => {
    const db = await createTestDb();
    const site = fakeSites();
    expect(await civicplusAgendas.run(context(db, site.fetch, NOW, null, 1))).toEqual({
      done: false,
      cursor: 'www.anokacountymn.gov',
      rowsChanged: 4,
    });
    site.requests = [];
    expect(await civicplusAgendas.run(context(db, site.fetch, NOW, 'www.anokacountymn.gov'))).toEqual({
      done: true,
      cursor: null,
      rowsChanged: 0,
    });
    expect(site.requests).toEqual(SITES.slice(1).map(pageUrl));
  });
});
