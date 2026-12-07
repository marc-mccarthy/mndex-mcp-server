import { type AccelaLicenseSite, accelaLicensesSource } from './accela-licenses.js';

export const SITE: AccelaLicenseSite = {
  id: 'roseville-licenses',
  acaUrl: 'https://aca-prod.accela.com/ROSEVILLE_MN',
  module: 'Licenses',
  agencyId: 'city-roseville',
  city: 'Roseville',
  countyFips: '27123',
  // Unchecked: the search form defaults to the last two years; empty weeks before the first record cost one search each.
  firstOpenedDate: '2010-01-01',
  projectName: 'name',
  noDateColumn: true,
};

export const rosevilleLicenses = accelaLicensesSource(SITE);
