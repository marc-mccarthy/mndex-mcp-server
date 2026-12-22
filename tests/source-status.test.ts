import { describe, expect, it, vi } from 'vitest';
import {
  LIVE_SOURCE_INFO,
  SOURCE_INFO,
  SOURCE_STATUS_NOTE,
  sourceRef,
  sourceStatus,
  sourcesOf,
  TABLE_SOURCES,
} from '../src/tools/sources.js';
import { callTool, type ToolResult } from './bid-rows.js';
import { createTestDb } from './d1.js';

const RENTAL_SOURCES = TABLE_SOURCES.business_licenses.filter((id) => id !== 'mngeo-health-facilities');

const EMPTY_ANSWERS: [string, Record<string, unknown>, string[]][] = [
  ['mndex_new_bids', { since: '2026-12-01' }, sourcesOf('opportunities')],
  ['mndex_search_bids', {}, sourcesOf('opportunities')],
  ['mndex_license_changes', { since: '2026-12-01' }, sourcesOf('licenses')],
  ['mndex_lookup_license', { city: 'Nowhere' }, sourcesOf('licenses')],
  ['mndex_contractor_profile', { name: 'Nobody' }, sourcesOf('licenses', 'permits', 'contract_awards', 'opportunities')],
  [
    'mndex_property_profile',
    { state_pin: '27053-NONE' },
    sourcesOf('parcels', 'permits', 'inspections', 'business_licenses', 'environmental_sites'),
  ],
  ['mndex_new_permits', { since: '2026-12-01' }, sourcesOf('permits')],
  ['mndex_contract_awards_for', {}, sourcesOf('contract_awards')],
  [
    'mndex_person_records',
    { name: 'Nobody' },
    sourcesOf('parcels', 'licenses', 'permits', 'contract_awards', 'inspections', 'business_licenses', 'payments', 'environmental_sites'),
  ],
  ['mndex_inspection_history', { name: 'Nobody' }, sourcesOf('inspections')],
  [
    'mndex_business_profile',
    { name: 'Nobody' },
    sourcesOf('business_licenses', 'contract_awards', 'payments', 'licenses', 'environmental_sites', 'permits'),
  ],
  ['mndex_state_contracts', {}, ['mmb-transparency']],
  ['mndex_new_business_licenses', { since: '2026-12-01' }, sourcesOf('business_licenses')],
  ['mndex_search_business_licenses', { city: 'Nowhere' }, sourcesOf('business_licenses')],
  ['mndex_vendor_payments', {}, sourcesOf('payments')],
  ['mndex_environmental_sites', { name: 'Nobody' }, sourcesOf('environmental_sites')],
  ['mndex_rental_licenses', {}, RENTAL_SOURCES],
  ['mndex_upcoming_meetings', {}, sourcesOf('meetings')],
  ['mndex_bill_hearings', { bill: 'HF1' }, ['leg-schedule']],
];

function body(result: ToolResult) {
  expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
  const [content] = result.content as { text: string }[];
  return JSON.parse(content.text);
}

async function setState(db: D1Database, sourceId: string, lastSuccessAt: string | null, inPass: number, lastError: string | null) {
  await db
    .prepare('INSERT INTO ingest_state (source_id, last_success_at, in_pass, last_error) VALUES (?, ?, ?, ?)')
    .bind(sourceId, lastSuccessAt, inPass, lastError)
    .run();
}

describe('sourceRef', () => {
  it('names every ingested and live source and links it over https when the record has no link of its own', () => {
    const refs = [...Object.keys(SOURCE_INFO), ...Object.keys(LIVE_SOURCE_INFO)].map((id) => sourceRef(id, null, '2026-12-22'));
    expect(refs.filter((ref) => ref.name.trim() === '' || !ref.link.startsWith('https://'))).toEqual([]);
  });
});

describe('TABLE_SOURCES', () => {
  it('lists every ingested source under a table, and only ingested sources', () => {
    const listed = new Set(Object.values(TABLE_SOURCES).flat());
    expect([...listed].filter((id) => SOURCE_INFO[id] === undefined)).toEqual([]);
    expect(Object.keys(SOURCE_INFO).filter((id) => !listed.has(id))).toEqual([]);
  });
});

describe('sourceStatus', () => {
  it('reads no ingest state when given no sources', async () => {
    const db = createTestDb();
    const prepare = vi.spyOn(db, 'prepare');
    expect(await sourceStatus(db, [])).toEqual({});
    expect(prepare).not.toHaveBeenCalled();
  });

  it('warns that an empty answer does not prove there are no records', async () => {
    expect(await sourceStatus(createTestDb(), ['mpca-wimn'])).toEqual({
      source_status: {
        note: 'These sources of this answer have not finished loading, are partway through a pass, or failed on their last run, so records may be missing: an empty list does not prove there are none.',
        sources: [{ source_id: 'mpca-wimn', name: SOURCE_INFO['mpca-wimn'].name, last_success_at: null, in_pass: false, last_error: null }],
      },
    });
  });
});

describe('an answer with no records names the sources it reads that are not fully loaded', () => {
  it.each(EMPTY_ANSWERS)('%s %o', async (tool, args, sourceIds) => {
    const answer = body(await callTool(createTestDb(), tool, args));
    expect(answer.source_status.note).toBe(SOURCE_STATUS_NOTE);
    expect(answer.source_status.sources.map((source: { source_id: string }) => source.source_id)).toEqual([...sourceIds].sort());
  });

  it("gives each source's name, last success, pass and last error, and leaves out the healthy ones", async () => {
    const db = createTestDb();
    await setState(db, 'mmb-transparency', null, 0, 'Oracle BI refused the user agent');
    const answer = body(await callTool(db, 'mndex_state_contracts', {}));
    expect(answer.source_status.sources).toEqual([
      {
        source_id: 'mmb-transparency',
        name: SOURCE_INFO['mmb-transparency'].name,
        last_success_at: null,
        in_pass: false,
        last_error: 'Oracle BI refused the user agent',
      },
    ]);
    await setState(db, 'leg-schedule', '2026-12-07T10:00:00Z', 1, null);
    expect(body(await callTool(db, 'mndex_bill_hearings', { bill: 'HF1' })).source_status.sources).toEqual([
      {
        source_id: 'leg-schedule',
        name: SOURCE_INFO['leg-schedule'].name,
        last_success_at: '2026-12-07T10:00:00Z',
        in_pass: true,
        last_error: null,
      },
    ]);
  });

  it('says nothing more when every source it reads finished its last pass without an error', async () => {
    const db = createTestDb();
    await setState(db, 'mpca-wimn', '2026-12-07T10:00:00Z', 0, null);
    expect(body(await callTool(db, 'mndex_environmental_sites', { name: 'Nobody' }))).toEqual({
      notice: expect.any(String),
      sites: [],
      next_cursor: null,
    });
  });

  it('says nothing more when the answer has records', async () => {
    const db = createTestDb();
    await db
      .prepare(
        `INSERT INTO meetings (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at, meeting_date)
        VALUES ('leg-schedule', 'M1', '2026-12-06T08:00:00Z', 'h', '2026-12-06T08:00:00Z', '2026-12-06T08:00:00Z', '2026-12-20')`,
      )
      .run();
    expect(body(await callTool(db, 'mndex_upcoming_meetings', { from: '2026-12-01' })).source_status).toBeUndefined();
  });

  it('names, in a profile, only the sources of its empty sections', async () => {
    const db = createTestDb();
    await db
      .prepare(
        `INSERT INTO licenses (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at, license_number,
          holder_kind, status, name_norm)
        VALUES ('dli-licenses', 'BC1', '2026-12-06T08:00:00Z', 'h', '2026-12-06T08:00:00Z', '2026-12-06T08:00:00Z', 'BC1',
          'business', 'issued', 'ACME')`,
      )
      .run();
    const answer = body(await callTool(db, 'mndex_contractor_profile', { name: 'Acme' }));
    expect(answer.licenses.items).toHaveLength(1);
    expect(answer.source_status.sources.map((source: { source_id: string }) => source.source_id)).toEqual(
      sourcesOf('permits', 'contract_awards', 'opportunities').sort(),
    );
  });
});
