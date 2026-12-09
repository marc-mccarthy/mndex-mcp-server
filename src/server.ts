import { type CallToolResult, McpServer } from '@modelcontextprotocol/server';
import { emailEnabled } from './billing/alert-email.js';
import type { Access } from './billing/metering.js';
import type { Env } from './env.js';
import { alerts, alertsInput } from './tools/alerts.js';
import { billHearings, billHearingsInput } from './tools/bill-hearings.js';
import { businessProfile, businessProfileInput } from './tools/business-profile.js';
import { contractAwardsFor, contractAwardsForInput } from './tools/contract-awards-for.js';
import { contractorProfile, contractorProfileInput } from './tools/contractor-profile.js';
import { environmentalSites, environmentalSitesInput } from './tools/environmental-sites.js';
import { impairedWaters, impairedWatersInput } from './tools/impaired-waters.js';
import { inspectionHistory, inspectionHistoryInput } from './tools/inspection-history.js';
import { licenseChanges, licenseChangesInput } from './tools/license-changes.js';
import { lookupLicense, lookupLicenseInput } from './tools/lookup-license.js';
import { newBids, newBidsInput } from './tools/new-bids.js';
import { newBusinessLicenses, newBusinessLicensesInput } from './tools/new-business-licenses.js';
import { newPermits, newPermitsInput } from './tools/new-permits.js';
import { personRecords, personRecordsInput } from './tools/person-records.js';
import { propertyProfile, propertyProfileInput } from './tools/property-profile.js';
import { rentalLicenses, rentalLicensesInput } from './tools/rental-licenses.js';
import { errorMessage, failureResult } from './tools/result.js';
import { roadConditions, roadConditionsInput } from './tools/road-conditions.js';
import { roadConstruction, roadConstructionInput } from './tools/road-construction.js';
import { schoolInfo, schoolInfoInput } from './tools/school-info.js';
import { searchBids, searchBidsInput } from './tools/search-bids.js';
import { searchBusinessLicenses, searchBusinessLicensesInput } from './tools/search-business-licenses.js';
import { stateContracts, stateContractsInput } from './tools/state-contracts.js';
import { transitDepartures, transitDeparturesInput } from './tools/transit-departures.js';
import { upcomingMeetings, upcomingMeetingsInput } from './tools/upcoming-meetings.js';
import { vendorPayments, vendorPaymentsInput } from './tools/vendor-payments.js';
import {
  alertEmail,
  alertEmailInput,
  alertWebhook,
  alertWebhookInput,
  watchAdd,
  watchAddInput,
  watchList,
  watchListInput,
  watchRemove,
  watchRemoveInput,
} from './tools/watch.js';
import { SERVER_NAME, VERSION } from './version.js';

interface SourceStatus {
  source_id: string;
  last_success_at: string | null;
  in_pass: boolean;
  next_due_at: string | null;
  last_error: string | null;
  rows_changed: number;
  rows_skipped: number;
  last_warning: string | null;
}

interface DatabaseStatus {
  database: string;
  last_load_at: string | null;
  sources: SourceStatus[];
}

// `last_load_at` is when the last finished hourly load started, so a stopped Cron Trigger shows as an old time.
async function databaseStatus(db: D1Database): Promise<DatabaseStatus> {
  try {
    const [ticks, sources] = await Promise.all([
      db.prepare('SELECT finished_tick_at FROM ingest_ticks WHERE id = 1').all<{ finished_tick_at: string }>(),
      db
        .prepare(
          `SELECT source_id, last_success_at, in_pass, next_due_at, last_error, rows_changed, rows_skipped, last_warning
           FROM ingest_state ORDER BY source_id`,
        )
        .all<Omit<SourceStatus, 'in_pass'> & { in_pass: number }>(),
    ]);
    const states = sources.results.map((row) => ({ ...row, in_pass: row.in_pass === 1 }));
    return { database: 'ok', last_load_at: ticks.results[0]?.finished_tick_at ?? null, sources: states };
  } catch (error) {
    console.error(`[mndex] mndex_status failed: ${errorMessage(error)}`);
    return { database: 'error', last_load_at: null, sources: [] };
  }
}

export async function statusResult(env: Env): Promise<CallToolResult> {
  const status = { server: SERVER_NAME, version: VERSION, ...(await databaseStatus(env.DB)) };
  return {
    content: [{ type: 'text', text: JSON.stringify(status) }],
    isError: status.database !== 'ok',
  };
}

function registerWatchTools(
  server: McpServer,
  env: Env,
  access: Access,
  metered: (run: () => Promise<CallToolResult>) => Promise<CallToolResult>,
) {
  server.registerTool(
    'mndex_watch_add',
    {
      title: 'Watch',
      description:
        'Pro and Business: watch a DLI license number, a contractor name, a parcel by statewide PIN, or save a search for new bids or new permits by words, county or city. mndex_alerts then reports what changed. Adding the same item twice returns the existing one.',
      inputSchema: watchAddInput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => metered(() => watchAdd(env.DB, access, args)),
  );
  server.registerTool(
    'mndex_watch_list',
    {
      title: 'Watch list',
      description: "The account's watch items, its plan's watch item limit and its alert webhook URL, in the order they were added.",
      inputSchema: watchListInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => metered(() => watchList(env.DB, access, args)),
  );
  server.registerTool(
    'mndex_watch_remove',
    {
      title: 'Stop watching',
      description: 'Remove one watch item by its id from mndex_watch_list.',
      inputSchema: watchRemoveInput,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    (args) => metered(() => watchRemove(env.DB, access, args)),
  );
  server.registerTool(
    'mndex_alerts',
    {
      title: 'Alerts',
      description:
        'Pro and Business: what changed for each watch item since the last call: license events (added, status or expiry changed, enforcement flagged, removed), new or changed permits, parcel changes, contract awards and new bids or permits matching a saved search, newest first. Each change carries its source name, link and as-of date.',
      inputSchema: alertsInput,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    (args) => metered(() => alerts(env.DB, access, args)),
  );
  server.registerTool(
    'mndex_alert_webhook',
    {
      title: 'Alert webhook',
      description:
        'Pro and Business: set an HTTPS URL that receives new alerts as a signed POST after each hourly ingest run, or leave url out to stop. Setting a URL returns a new signing secret, shown once.',
      inputSchema: alertWebhookInput,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    (args) => metered(() => alertWebhook(env.DB, access, args)),
  );
  server.registerTool(
    'mndex_alert_email',
    {
      title: 'Alert email',
      description:
        'Pro and Business: set an email address that gets one digest of new alerts at most once a day, after the hourly ingest runs, or leave email out to stop.',
      inputSchema: alertEmailInput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => metered(() => alertEmail(env.DB, access, args, emailEnabled(env))),
  );
}

export function createMndexServer(env: Env, access: Access): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: VERSION });
  const metered = async (run: () => Promise<CallToolResult>) =>
    (await access.meter().catch((error: unknown) => failureResult('metering', error))) ?? run();
  server.registerTool(
    'mndex_status',
    {
      title: 'MNdex status',
      description:
        'Reports the server version, whether the records database answers, when the last hourly load finished, and for each source when it last loaded, whether it is partway through a pass, when it is next due, its last error, and how many records its current or last pass skipped with the first reason.',
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () => statusResult(env),
  );
  server.registerTool(
    'mndex_new_bids',
    {
      title: 'New bids',
      description:
        'Bids, RFPs and other solicitations from Minnesota state, county and city sources that MNdex first saw since a date, newest first. Only bids still open for bidding unless include_closed is set. Filter by agency, county, city, category, type or keyword. Each bid carries whether its due time has passed, its source name, link and as-of date.',
      inputSchema: newBidsInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => metered(() => newBids(env.DB, args)),
  );
  server.registerTool(
    'mndex_search_bids',
    {
      title: 'Search bids',
      description:
        'Search open and past Minnesota bids, RFPs and other solicitations by keyword, agency, status, due-date window, county, city, category, type or bid number (agency, QuestCDN or MnDOT SP). Open bids come soonest due first, others latest due first. Each bid carries whether its due time has passed, its documents, source name, link and as-of date.',
      inputSchema: searchBidsInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => metered(() => searchBids(env.DB, args)),
  );
  server.registerTool(
    'mndex_license_changes',
    {
      title: 'License changes',
      description:
        'Minnesota DLI contractor and trade licenses added, changed, lapsed, revoked, suspended, flagged for enforcement or dropped since a date, newest first. Filter by kind of change, new status, license type, subtype, city or ZIP. Each change carries the license, its source name, link and as-of date.',
      inputSchema: licenseChangesInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => metered(() => licenseChanges(env.DB, args)),
  );
  server.registerTool(
    'mndex_contractor_profile',
    {
      title: 'Contractor profile',
      description:
        'One Minnesota contractor by DLI license number or name: license status and change history, permits pulled, contract awards won and bids placed, newest first. Rows matched by license number name that license; rows matched by name are possible matches. Each row carries its source name, link and as-of date.',
      inputSchema: contractorProfileInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => metered(() => contractorProfile(env.DB, args)),
  );
  server.registerTool(
    'mndex_property_profile',
    {
      title: 'Property profile',
      description:
        'One Minnesota property by statewide parcel id (state_pin) or street address and city: owner and taxpayer, market value and tax, use and building, sale history, permits and inspections, newest first, then business and rental licenses (current ones first) and MPCA environmental sites (active ones first). Rows matched by address are possible matches. Each row carries its source name, link and as-of date.',
      inputSchema: propertyProfileInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => metered(() => propertyProfile(env.DB, args)),
  );
  server.registerTool(
    'mndex_new_permits',
    {
      title: 'New permits',
      description:
        'Minnesota building permits issued, or applied for, since a date, newest first. Filter by city, county, permit type, keyword, status, minimum valuation, contractor name or DLI license number. Each permit carries its contacts, source name, link and as-of date.',
      inputSchema: newPermitsInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => metered(() => newPermits(env.DB, args)),
  );
  server.registerTool(
    'mndex_lookup_license',
    {
      title: 'Look up license',
      description:
        'Minnesota DLI contractor and trade licenses by license number, or license holders by name (whole name or first words, as possible matches), license type, status or city, in license number order. Each license carries its holder, status, dates, source name, link and as-of date.',
      inputSchema: lookupLicenseInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => metered(() => lookupLicense(env.DB, args)),
  );
  server.registerTool(
    'mndex_contract_awards_for',
    {
      title: 'Contract awards',
      description:
        'Minnesota public contract awards and bid tabulations, newest first: who won, at what price and who else bid. Filter by agency, awardee or bidder name (whole name or first words, as possible matches), words in the title or award text and an award date window. Each award carries its bidders, its solicitation where the source lists it, its source name, link and as-of date.',
      inputSchema: contractAwardsForInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => metered(() => contractAwardsFor(env.DB, args)),
  );
  server.registerTool(
    'mndex_person_records',
    {
      title: 'Person records',
      description:
        'Every Minnesota record in MNdex where a name appears in its published role: parcel owner or taxpayer, license holder or DBA, permit owner, applicant or contractor, contract awardee or bidder, inspected food facility, business licensee or DBA, license owner, officer, applicant or trade card holder, health facility administrator, state contract or payment payee, MPCA environmental site. Matches the whole name or its first words, and state payees also with the last word first (SWIFT lists people as LAST FIRST); results are possible matches, joined only by a shared license number, parcel PIN, vendor id or business id. Each match carries a summary of its record, its source name, link and as-of date.',
      inputSchema: personRecordsInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => metered(() => personRecords(env.DB, args)),
  );
  server.registerTool(
    'mndex_inspection_history',
    {
      title: 'Inspection history',
      description:
        'Minnesota food inspections (Minneapolis today), newest first, by facility name (whole name or first words, as possible matches), city food license number, street address and city, or statewide parcel id, optionally since a date. Each inspection carries its type, date, score, every violation with its rule, priority, points and inspector comments, its source name, link and as-of date.',
      inputSchema: inspectionHistoryInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => metered(() => inspectionHistory(env.DB, args)),
  );
  server.registerTool(
    'mndex_business_profile',
    {
      title: 'Business profile',
      description:
        'One Minnesota business by name (whole name or first words, as possible matches): city and state business licenses with their published owners, officers and contacts, state contracts and bid awards, state payments by budget year, DLI licenses, MPCA environmental sites and permits pulled as contractor. Each row carries its source name, link and as-of date.',
      inputSchema: businessProfileInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => metered(() => businessProfile(env.DB, args)),
  );
  server.registerTool(
    'mndex_state_contracts',
    {
      title: 'State contracts',
      description:
        'Minnesota state agency contracts from MN Open Checkbook: contract number, agency, contract type, payee, total amount, start and end dates. Filter by payee name (whole name or first words, as possible matches), agency, contract type, amount range and start or end date windows; sort newest first or ending soonest, which finds contracts coming up for re-bid. Each contract carries its source name, link and as-of date.',
      inputSchema: stateContractsInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => metered(() => stateContracts(env.DB, args)),
  );
  server.registerTool(
    'mndex_new_business_licenses',
    {
      title: 'New business licenses',
      description:
        'Minnesota city and state business licenses (liquor, rental, food, tobacco, trade cards, health facilities) dated since a date, newest first: by issue or application date, or by when MNdex first saw or last saw a change in them (the alert feed). Filter by city, county, category, license type words or status. Each license carries its holder, DBA, status, dates, address, published owners, officers and contacts, its source name, link and as-of date.',
      inputSchema: newBusinessLicensesInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => metered(() => newBusinessLicenses(env.DB, args)),
  );
  server.registerTool(
    'mndex_search_business_licenses',
    {
      title: 'Search business licenses',
      description:
        'Minnesota city and state business licenses (liquor, rental, food, tobacco, trade cards, health facilities) by licensee, DBA or published contact name (whole name or first words, as possible matches), license number, street address and city, parcel id, city, county, category, license type words or status; active licenses first. Each license carries its holder, DBA, status, dates, address, published owners, officers, applicants and card holders, its source name, link and as-of date.',
      inputSchema: searchBusinessLicensesInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => metered(() => searchBusinessLicenses(env.DB, args)),
  );
  server.registerTool(
    'mndex_vendor_payments',
    {
      title: 'Vendor payments',
      description:
        'What the State of Minnesota paid each payee in a budget year, from MN Open Checkbook: ranked by yearly total, or latest year first. Filter by payee name (whole name or first words, as possible matches), budget year and a minimum amount. Each row carries its source name, link and as-of date.',
      inputSchema: vendorPaymentsInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => metered(() => vendorPayments(env.DB, args)),
  );
  server.registerTool(
    'mndex_environmental_sites',
    {
      title: 'Environmental sites',
      description:
        'Minnesota Pollution Control Agency sites (air permits, stormwater, tanks, leak sites, cleanups and other programs) by site name (whole name or first words, as possible matches), street address and city, parcel id, city, county, program or activity words, or active flag; active sites first, then by name. Each site carries its address, programs, activities, MPCA ids, industry, institutional control flag, location, source name, link and as-of date; for due diligence on a property or business.',
      inputSchema: environmentalSitesInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => metered(() => environmentalSites(env.DB, args)),
  );
  server.registerTool(
    'mndex_rental_licenses',
    {
      title: 'Rental licenses',
      description:
        'Minnesota city rental licenses (Minneapolis, Saint Paul, Rochester, Shakopee, Cottage Grove, Maplewood, Roseville) by owner, DBA or published contact name (whole name or first words, as possible matches), street address and city, parcel id, city, county, minimum units or status; most units first. Each license carries its status, dates, address, units, published owners, applicants and managers, the parcel owner, taxpayer and market value where the parcel is known, its source name, link and as-of date; for investors, property managers and lenders.',
      inputSchema: rentalLicensesInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => metered(() => rentalLicenses(env.DB, args)),
  );
  server.registerTool(
    'mndex_upcoming_meetings',
    {
      title: 'Upcoming meetings',
      description:
        'Minnesota public meetings from a date (default today) onward, soonest first: legislative committee hearings with agenda and bills, county and city board agendas and minutes (Washington and Anoka counties, Maple Grove, St. Cloud), and state board meetings and public hearings from the State Register. Filter by board or committee name words, title or agenda words, date window, legislative chamber, county FIPS or city. Each meeting carries its time, location, links, source name and as-of date.',
      inputSchema: upcomingMeetingsInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => metered(() => upcomingMeetings(env.DB, args)),
  );
  server.registerTool(
    'mndex_bill_hearings',
    {
      title: 'Bill hearings',
      description:
        'When and where a Minnesota bill (House or Senate file number, e.g. HF1316) is on a legislative committee agenda, earliest first, optionally for one session year or from a date. Each hearing carries the committee, chamber, time, location, chair, agenda, every bill on the agenda with author, title and status link, and its source name, link and as-of date.',
      inputSchema: billHearingsInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => metered(() => billHearings(env.DB, args)),
  );
  server.registerTool(
    'mndex_road_conditions',
    {
      title: 'Road conditions',
      description:
        'Active Minnesota 511 events from MnDOT, fetched live and kept for a minute: closures, crashes, winter driving conditions, frost, construction, maintenance and weight or length limits, most severe first. Filter by road (I-94, US 10, MN 36), words such as a city name, or a point and radius; normal driving conditions only on request. Each event carries its headline, location, description, start, end and update times, a point, its source name, link and as-of time.',
      inputSchema: roadConditionsInput,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    (args) => metered(() => roadConditions(env, args)),
  );
  server.registerTool(
    'mndex_road_construction',
    {
      title: 'Road construction',
      description:
        'MnDOT work zones from its public Work Zone Data Exchange feed, fetched live and kept 15 minutes, soonest start first. Filter by road (I-94, US 10, MN 36), words in the description or type of work, status (planned, pending, active, completed, cancelled; a zone with no status counts by its dates), a date window or a point and radius. Each work zone carries its roads, direction, mileposts, start and end dates with their accuracy, lane impact, a point, its source name, link and as-of time.',
      inputSchema: roadConstructionInput,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    (args) => metered(() => roadConstruction(env, args)),
  );
  server.registerTool(
    'mndex_school_info',
    {
      title: 'School info',
      description:
        "Minnesota public and nonpublic schools from the Department of Education's school locations, fetched live and kept a day, by name, city, county, district, type or a point and radius, in name order. Each school carries its grades, address, district, county, website and point, and for public schools the latest NCES Common Core of Data: students by grade and race, teachers, student/teacher ratio and free or reduced lunch counts. With a point, the answer also names the district and the elementary, middle and high schools whose attendance areas cover it. Every part carries its source name, link and as-of date.",
      inputSchema: schoolInfoInput,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    (args) => metered(() => schoolInfo(env, args)),
  );
  server.registerTool(
    'mndex_transit_departures',
    {
      title: 'Transit departures',
      description:
        "Next departures at a Twin Cities transit stop from Metro Transit's NexTrip, fetched live and kept 30 seconds, in NexTrip's order, for Metro Transit and the other agencies NexTrip carries (Minnesota Valley, Maple Grove, Plymouth, SouthWest Transit, the airport, the University of Minnesota). Give the stop number from the stop sign, and optionally a route. Each departure carries its route, direction, destination, time, whether the time is real time or scheduled, and the stop's alerts, with the source name, link and as-of time.",
      inputSchema: transitDeparturesInput,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    (args) => metered(() => transitDepartures(env, args)),
  );
  server.registerTool(
    'mndex_impaired_waters',
    {
      title: 'Impaired waters',
      description:
        "Whether a Minnesota lake or stream is on the MPCA's impaired waters list (2024, approved by EPA), fetched live and kept a day, in name order. Search by name, county, assessment unit id (a DNR lake id such as 27-0133-00) or impairment (mercury in fish is Hg-F; also nutrients, E. coli, chloride, PFOS). Each water carries its impairments, the year each was first listed and the use it harms (AQC aquatic consumption, AQR aquatic recreation, AQL aquatic life), which impairments are new in 2024 and which have an approved TMDL study, its watershed, the source name, link and as-of date, and MPCA's disclaimer, which must be passed on with the data.",
      inputSchema: impairedWatersInput,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    (args) => metered(() => impairedWaters(env, args)),
  );
  registerWatchTools(server, env, access, metered);
  return server;
}
