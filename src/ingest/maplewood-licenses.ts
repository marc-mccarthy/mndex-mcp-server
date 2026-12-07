import { accelaLicensesSource } from './accela-licenses.js';
import type { AccelaSearchSite } from './accela-permits.js';

export const SITE: AccelaSearchSite = {
  id: 'maplewood-licenses',
  acaUrl: 'https://aca-prod.accela.com/MAPLEWOOD',
  module: 'Licenses',
  agencyId: 'city-maplewood',
  city: 'Maplewood',
  countyFips: '27123',
  // Unchecked: the search form defaults to the last ten years; empty weeks before the first record cost one search each.
  firstOpenedDate: '2010-01-01',
};

export const maplewoodLicenses = accelaLicensesSource(SITE);
