import { type AccelaLicenseSite, accelaLicensesSource, type LicenseContact, type LicenseDetail } from './accela-licenses.js';
import { owner, text } from './accela-permits.js';

const SOURCE_ID = 'rochester-licenses';

// Application Information fields kept in `details`, by their label on the page.
const DETAIL_FIELDS: Record<string, string> = {
  building_type: 'Building Type',
  term_of_certificate_years: 'Term of Certificate',
  variance: 'Variance',
  owner_occupies_one_unit: 'Owner Occupies One Unit',
  in_compliance_date: 'In Compliance Date',
  next_inspection_date: 'Next Inspection Date',
};
const UNITS_LABEL = 'Number of Units (Not occupied by Owner)';

const escapeLabel = (label: string) => label.replace(/[()]/g, '\\$&');

function field(html: string, label: string): string | null {
  return text(new RegExp(`>${escapeLabel(label)}: </span>\\s*</div>\\s*<div[^>]*>\\s*<span[^>]*>([^<]*)</span>`).exec(html)?.[1]);
}

// Related Contacts: one block per contact, headed "Manager information". The "Property Owner information" block
// repeats the Owner section, which is read instead. A manager is stored as the person and, apart, the company.
export function relatedContacts(html: string): LicenseContact[] {
  const contacts: LicenseContact[] = [];
  const seen = new Set<string>();
  const add = (contact: LicenseContact) => {
    const key = JSON.stringify(contact);
    if (seen.has(key)) return;
    seen.add(key);
    contacts.push(contact);
  };
  for (const [, heading, block] of html.matchAll(/<h2>([^<]+?) information<\/h2>([\s\S]*?)<\/table>/g)) {
    if (heading === 'Property Owner') continue;
    const part = (name: string) => text(new RegExp(`class='contactinfo_${name}'>([^<]*)<`).exec(block)?.[1]);
    const person = text(['firstname', 'middlename', 'lastname'].map(part).join(' '));
    const lines = [part('addressline1'), part('addressline2'), part('region')].filter((line) => line !== null);
    const address = lines.length === 0 ? null : lines.join(', ');
    const company = part('businessname');
    if (person !== null) add({ role: 'other', roleRaw: heading, name: person, address });
    if (company !== null) add({ role: 'other', roleRaw: `${heading} company`, name: company, address });
  }
  return contacts;
}

export function readDetail(html: string, url: string): LicenseDetail {
  if (!html.includes('_lblRecordStatus"')) throw new Error(`${SOURCE_ID}: ${url} has no record detail`);
  const unitsText = field(html, UNITS_LABEL);
  const units = unitsText === null ? null : Number(unitsText);
  if (units !== null && !Number.isInteger(units)) throw new Error(`${SOURCE_ID}: ${url} has a non-numeric unit count "${unitsText}"`);
  const values: [string, string | null][] = [
    ['project_description', text(/Project Description:<\/span><\/h1>[\s\S]*?<td>([^<]*)<\/td>/.exec(html)?.[1])],
    ...Object.entries(DETAIL_FIELDS).map(([key, label]): [string, string | null] => [key, field(html, label)]),
    // The last six digits of the Olmsted County PIN; too short to build a state_pin from.
    ['parcel_number', text(/Parcel Number:([^<]*)</.exec(html)?.[1])],
    ['subdivision', text(/Subdivision:([^<]*)</.exec(html)?.[1])],
  ];
  const present = values.filter((entry): entry is [string, string] => entry[1] !== null);
  const holder = owner(html);
  return {
    units,
    details: present.length === 0 ? null : Object.fromEntries(present),
    contacts: [...(holder === null ? [] : [{ role: 'owner' as const, roleRaw: 'Owner', ...holder }]), ...relatedContacts(html)],
  };
}

export const SITE: AccelaLicenseSite = {
  id: SOURCE_ID,
  acaUrl: 'https://aca-prod.accela.com/ROCHESTER',
  module: 'Licenses',
  agencyId: 'city-rochester',
  city: 'Rochester',
  countyFips: '27109',
  // Unchecked: the search form defaults to 1994; a rental license runs two years, so a renewal is a new record.
  firstOpenedDate: '2010-01-01',
  projectName: 'dba',
  readDetail,
};

export const rochesterLicenses = accelaLicensesSource(SITE);
