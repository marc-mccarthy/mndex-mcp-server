import { type EnergovSite, energovPermitsSource } from './energov-permits.js';

export const SITE: EnergovSite = {
  id: 'cottage-grove-permits',
  selfServiceUrl: 'https://eplcss.cottagegrovemn.gov/energov_prod/selfservice',
  tenant: 'CottageGroveMNProd',
  agencyId: 'city-cottage-grove',
  city: 'Cottage Grove',
  countyFips: '27163',
  pinDigits: 13,
  // The search's oldest issue date is 1994-01-31, on imported legacy permits.
  firstIssueDate: '1994-01-01',
  sharedKeyPrefix: 'cottage-grove-energov',
};

export const cottageGrovePermits = energovPermitsSource(SITE);
