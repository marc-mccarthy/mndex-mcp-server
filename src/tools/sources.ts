export interface SourceInfo {
  name: string;
  url: string;
}

export const SOURCE_INFO: Record<string, SourceInfo> = {
  'anoka-county-bids': { name: 'Anoka County bids and proposals', url: 'https://www.anokacountymn.gov/288/Current-Bids-and-Proposals' },
  'apple-valley-bids': { name: 'City of Apple Valley bid postings', url: 'https://www.applevalleymn.gov/bids.aspx' },
  'blaine-bids': { name: 'City of Blaine bid postings', url: 'https://www.blainemn.gov/bids.aspx' },
  'blaine-permits': { name: 'City of Blaine permit search', url: 'https://blaine.ims16.com/ims/Find3?cat=Permits' },
  'bloomington-bids': {
    name: 'City of Bloomington bids and requests for proposals',
    url: 'https://www.bloomingtonmn.gov/pur/bids-and-requests-proposals-advertisement',
  },
  'bloomington-permits': {
    name: 'City of Bloomington monthly building permits issued',
    url: 'https://www.bloomingtonmn.gov/bldg/permit-status-inspection-results-and-monthly-building-reports',
  },
  'brooklyn-park-bids': {
    name: 'City of Brooklyn Park bids and RFPs',
    url: 'https://www.brooklynpark.org/city-information/bids-rfps/',
  },
  'brooklyn-park-permits': {
    name: 'City of Brooklyn Park building permit reports',
    url: 'https://www.brooklynpark.org/building-permits-and-inspections/building-permit-reports/',
  },
  'burnsville-bids': {
    name: 'City of Burnsville requests for proposals',
    url: 'https://www.burnsvillemn.gov/501/Bids-and-RFPs',
  },
  'burnsville-permits': {
    name: 'City of Burnsville monthly commercial building permit reports',
    url: 'https://www.burnsvillemn.gov/1549/Permit-Reports',
  },
  'civicplus-agendas': {
    name: 'County and city CivicPlus Agenda Centers (Washington and Anoka counties, Maple Grove, St. Cloud)',
    url: 'https://www.washingtoncountymn.gov/AgendaCenter',
  },
  connex: { name: 'RTVision Connex contract board', url: 'https://connex.rtvision.com/contracts/out-for-bid' },
  'coon-rapids-bids': {
    name: 'City of Coon Rapids requests for proposals and quotations',
    url: 'https://www.coonrapidsmn.gov/1150/Request-for-ProposalsQuotations',
  },
  'cottage-grove-licenses': {
    name: 'City of Cottage Grove licenses (EnerGov)',
    url: 'https://eplcss.cottagegrovemn.gov/energov_prod/selfservice#/search',
  },
  'cottage-grove-permits': {
    name: 'City of Cottage Grove permit history (EnerGov)',
    url: 'https://eplcss.cottagegrovemn.gov/energov_prod/selfservice#/search',
  },
  'dakota-county-bids': {
    name: 'Dakota County bids, proposals and solicitations',
    url: 'https://dakotacountymn.gov/businesses/bid-proposals-information',
  },
  'dli-licenses': {
    name: 'Minnesota DLI license, registration and certificate export',
    url: 'https://www.dli.mn.gov/license-and-registration-lookup',
  },
  'eagan-bids': { name: 'City of Eagan bids previously received and awarded', url: 'https://cityofeagan.com/rfp' },
  'hennepin-septic': {
    name: 'Hennepin County septic sites and permits (Natural Resources map)',
    url: 'https://gis.hennepin.us/naturalresources',
  },
  'hennepin-supplier-portal': {
    name: 'Hennepin County Supplier Portal',
    url: 'https://supplier.hennepin.us/psc/fprd/SUPPLIER/ERP/c/SCP_PUBLIC_MENU_FL.SCP_PUB_BID_CMP_FL.GBL',
  },
  'lakeville-bids': { name: 'City of Lakeville bid postings', url: 'https://www.lakevillemn.gov/bids.aspx' },
  'leg-schedule': { name: 'Minnesota Legislature combined meeting calendar', url: 'https://www.leg.mn.gov/cal' },
  'legistar-meetings': {
    name: 'City of Saint Paul and Dakota County meetings (Legistar)',
    url: 'https://stpaul.legistar.com/Calendar.aspx',
  },
  'logis-epermits': { name: 'LOGIS ePermits public permit search', url: 'https://epermits.logis.org/default.aspx' },
  'maple-grove-bids': { name: 'City of Maple Grove bids', url: 'https://www.maplegrovemn.gov/bids.aspx' },
  'maplewood-licenses': {
    name: 'City of Maplewood licenses (Accela Citizen Access)',
    url: 'https://aca-prod.accela.com/MAPLEWOOD/Cap/CapHome.aspx?module=Licenses&TabName=Licenses',
  },
  'maplewood-permits': {
    name: 'City of Maplewood permits (Accela Citizen Access)',
    url: 'https://aca-prod.accela.com/MAPLEWOOD/Cap/CapHome.aspx?module=Building&TabName=Building',
  },
  'metrogis-parcels': { name: 'MetroGIS Regional Parcel Dataset', url: 'https://metrogis.org/how-do-i-get/parcel-data' },
  'minneapolis-food-inspections': {
    name: 'City of Minneapolis food inspections (Open Data)',
    url: 'https://opendata.minneapolismn.gov/datasets/cityoflakes::food-inspections/about',
  },
  'minneapolis-licenses': {
    name: 'City of Minneapolis liquor and rental licenses (Open Data)',
    url: 'https://opendata.minneapolismn.gov/datasets/281d9fb06eb6413ab1c9d3ac7bfb4830_0/about',
  },
  'minneapolis-permits': {
    name: 'City of Minneapolis CCS permits (Open Data)',
    url: 'https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services/CCS_Permits/FeatureServer/0',
  },
  'minnetonka-bids': { name: 'City of Minnetonka bid postings', url: 'https://www.minnetonkamn.gov/services/projects/bid-postings' },
  'mmb-transparency': {
    name: 'Minnesota Management and Budget, MN Open Checkbook',
    url: 'https://mn.gov/mmb/transparency-mn/contracts-grants.jsp',
  },
  'mndot-lettings': { name: 'MnDOT highway construction lettings', url: 'https://transport.dot.state.mn.us/PostLetting/Abstract.aspx' },
  'mngeo-health-facilities': {
    name: 'MDH hospitals and nursing and boarding care homes (Minnesota Geospatial Commons)',
    url: 'https://operations.gis.data.mn.gov/api/publicdownload/download/494/metadata.pdf',
  },
  'moorhead-bids': {
    name: 'City of Moorhead Bids and Procurement',
    url: 'https://www.moorheadmn.gov/business-development/bids-and-procurement/',
  },
  'moorhead-permits': {
    name: 'City of Moorhead monthly New Homes reports',
    url: 'https://www.moorheadmn.gov/news/building-and-housing/',
  },
  'mpca-wimn': {
    name: "MPCA What's In My Neighborhood sites (Minnesota Geospatial Commons)",
    url: 'https://operations.gis.data.mn.gov/api/publicdownload/download/326/metadata.pdf',
  },
  'open-parcels': { name: 'Open Parcels in Minnesota', url: 'https://gis.data.mn.gov/datasets/open-parcels-in-minnesota' },
  'ramsey-county-opportunities': {
    name: 'Ramsey County open and closed opportunities',
    url: 'https://www.ramseycountymn.gov/businesses/doing-business-ramsey-county',
  },
  'rochester-bids': {
    name: 'City of Rochester bid and proposal requests',
    url: 'https://www.rochestermn.gov/business-development/bid-proposal-requests/',
  },
  'rochester-licenses': {
    name: 'City of Rochester rental housing licenses (Accela Citizen Access)',
    url: 'https://aca-prod.accela.com/ROCHESTER/Cap/CapHome.aspx?module=Licenses&TabName=Licenses',
  },
  'rochester-permits': {
    name: 'City of Rochester monthly building permit detail',
    url: 'https://lf.rochestermn.gov/WebLink/Browse.aspx?id=3001428&dbid=0&repo=ROCHESTER',
  },
  'roseville-licenses': {
    name: 'City of Roseville licenses (Accela Citizen Access)',
    url: 'https://aca-prod.accela.com/ROSEVILLE_MN/Cap/CapHome.aspx?module=Licenses&TabName=Licenses',
  },
  'roseville-permits': {
    name: 'City of Roseville permits (Accela Citizen Access)',
    url: 'https://aca-prod.accela.com/ROSEVILLE_MN/Cap/CapHome.aspx?module=Building&TabName=Building',
  },
  'saint-paul-bids': { name: 'City of Saint Paul Supplier Portal bids and RFPs', url: 'https://www.stpaulbids.com/' },
  'saint-paul-licenses': {
    name: 'City of Saint Paul PAULIE licenses and competency cards',
    url: 'https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice#/search',
  },
  'saint-paul-permits': {
    name: 'City of Saint Paul PAULIE permits',
    url: 'https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice#/search',
  },
  'saint-paul-permits-open-data': {
    name: 'City of Saint Paul approved building permits (Open Information)',
    url: 'https://services1.arcgis.com/9meaaHE3uiba0zr8/arcgis/rest/services/Approved_Building_Permits/FeatureServer/0',
  },
  'shakopee-bids': { name: 'City of Shakopee RFPs and bids', url: 'https://shakopeemn.gov/business_development/rfps_bids.php' },
  'shakopee-licenses': {
    name: 'City of Shakopee ePortal licenses',
    url: 'https://shakopeemn-energovpub.tylerhost.net/apps/selfservice#/search',
  },
  'shakopee-permits': {
    name: 'City of Shakopee ePortal permits',
    url: 'https://shakopeemn-energovpub.tylerhost.net/apps/selfservice#/search',
  },
  'spps-bids': {
    name: 'Saint Paul Public Schools open bids and RFPs (GetAll)',
    url: 'https://www.spps.org/about/departments/business-financial-affairs/purchasing-services/opportunities/advertised-bids-and-rfps',
  },
  'st-cloud-bids': { name: 'City of St. Cloud bid postings', url: 'https://www.ci.stcloud.mn.us/bids.aspx' },
  'st-cloud-permits': {
    name: 'City of St. Cloud building permit reports',
    url: 'https://www.ci.stcloud.mn.us/812/Building-Permit-Reports',
  },
  'st-louis-park-bids': { name: 'City of St. Louis Park legal notices', url: 'https://www.stlouisparkmn.gov/Government/Legal-Notices' },
  'state-register': { name: 'Minnesota State Register', url: 'https://www.revisor.mn.gov/state_register/' },
  'washington-county-bids': { name: 'Washington County bids', url: 'https://washingtoncountymn.gov/bids.aspx' },
};

// Live sources (DATA DESIGN 1): queried at call time, never ingested, so not in SOURCE_INFO or ingest_state.
export const LIVE_SOURCE_INFO: Record<string, SourceInfo> = {
  'mndot-511': { name: 'Minnesota 511 traveler information (MnDOT)', url: 'https://511mn.org/' },
  'mndot-wzdx': { name: 'MnDOT Work Zone Data Exchange feed', url: 'https://mn.carsprogram.org/hub/index.jsf' },
  'mde-schools': {
    name: 'MDE school locations, districts and attendance areas (Minnesota Geospatial Commons)',
    url: 'https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mde',
  },
  'nces-ccd': { name: 'NCES Common Core of Data, public school characteristics', url: 'https://nces.ed.gov/ccd/' },
  'metro-transit': { name: 'Metro Transit NexTrip real-time departures', url: 'https://svc.metrotransit.org/' },
  'mpca-impaired-waters': {
    name: 'MPCA impaired waters list, 2024, approved by EPA (Minnesota Geospatial Commons)',
    url: 'https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_pca/env_impaired_water_2024/FeatureServer',
  },
};

export interface SourceRef {
  id: string;
  name: string;
  link: string;
  as_of: string;
}

export function sourceRef(sourceId: string, link: string | null, asOf: string): SourceRef {
  const info = SOURCE_INFO[sourceId] ?? LIVE_SOURCE_INFO[sourceId];
  if (info === undefined) throw new Error(`no name for source ${sourceId}`);
  return { id: sourceId, name: info.name, link: link ?? info.url, as_of: asOf };
}

// The ingested sources that fill each table the tools read, so an answer with no records can name the ones that are
// not fully loaded. Every SOURCE_INFO source is in at least one list.
export const TABLE_SOURCES = {
  opportunities: [
    'anoka-county-bids',
    'apple-valley-bids',
    'blaine-bids',
    'bloomington-bids',
    'brooklyn-park-bids',
    'burnsville-bids',
    'connex',
    'coon-rapids-bids',
    'dakota-county-bids',
    'eagan-bids',
    'hennepin-supplier-portal',
    'lakeville-bids',
    'maple-grove-bids',
    'minnetonka-bids',
    'mndot-lettings',
    'moorhead-bids',
    'ramsey-county-opportunities',
    'rochester-bids',
    'saint-paul-bids',
    'shakopee-bids',
    'spps-bids',
    'st-cloud-bids',
    'st-louis-park-bids',
    'state-register',
    'washington-county-bids',
  ],
  contract_awards: ['anoka-county-bids', 'connex', 'eagan-bids', 'maple-grove-bids', 'mmb-transparency', 'mndot-lettings'],
  permits: [
    'blaine-permits',
    'bloomington-permits',
    'brooklyn-park-permits',
    'burnsville-permits',
    'cottage-grove-permits',
    'hennepin-septic',
    'logis-epermits',
    'maplewood-permits',
    'minneapolis-permits',
    'moorhead-permits',
    'rochester-permits',
    'roseville-permits',
    'saint-paul-permits',
    'saint-paul-permits-open-data',
    'shakopee-permits',
    'st-cloud-permits',
  ],
  licenses: ['dli-licenses'],
  business_licenses: [
    'cottage-grove-licenses',
    'maplewood-licenses',
    'minneapolis-licenses',
    'mngeo-health-facilities',
    'rochester-licenses',
    'roseville-licenses',
    'saint-paul-licenses',
    'shakopee-licenses',
  ],
  payments: ['mmb-transparency'],
  environmental_sites: ['mpca-wimn'],
  inspections: ['minneapolis-food-inspections'],
  parcels: ['metrogis-parcels', 'open-parcels'],
  meetings: ['civicplus-agendas', 'leg-schedule', 'legistar-meetings', 'state-register'],
};

export type SourceTable = keyof typeof TABLE_SOURCES;

export const sourcesOf = (...tables: SourceTable[]): string[] => [...new Set(tables.flatMap((table) => TABLE_SOURCES[table]))];

// The sources of a profile's empty sections: each section with no items names the sources of its tables.
export const emptySectionSources = (sections: [{ items: unknown[] }, SourceTable[]][]): string[] =>
  sourcesOf(...sections.flatMap(([section, tables]) => (section.items.length === 0 ? tables : [])));

export const whenEmpty = (rows: unknown[], sourceIds: string[]): string[] => (rows.length === 0 ? sourceIds : []);

interface StateRow {
  source_id: string;
  last_success_at: string | null;
  in_pass: number;
  last_error: string | null;
}

export const SOURCE_STATUS_NOTE =
  'These sources of this answer have not finished loading, are partway through a pass, or failed on their last run, so records may be missing: an empty list does not prove there are none.';

// For an answer, or a section, with no records: the sources it reads that never finished a load, are mid-pass or
// last failed, from ingest_state. Nothing when none are, or when no source ids are given.
export async function sourceStatus(db: D1Database, sourceIds: string[]) {
  if (sourceIds.length === 0) return {};
  const { results } = await db
    .prepare(
      `SELECT j.value AS source_id, s.last_success_at, coalesce(s.in_pass, 0) AS in_pass, s.last_error
        FROM json_each(?) j LEFT JOIN ingest_state s ON s.source_id = j.value
        WHERE s.last_success_at IS NULL OR s.in_pass = 1 OR s.last_error IS NOT NULL ORDER BY j.value`,
    )
    .bind(JSON.stringify([...new Set(sourceIds)]))
    .all<StateRow>();
  if (results.length === 0) return {};
  const sources = results.map((row) => ({
    source_id: row.source_id,
    name: SOURCE_INFO[row.source_id].name,
    last_success_at: row.last_success_at,
    in_pass: row.in_pass === 1,
    last_error: row.last_error,
  }));
  return { source_status: { note: SOURCE_STATUS_NOTE, sources } };
}
