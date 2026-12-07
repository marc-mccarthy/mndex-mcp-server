import { type EnergovSite, energovPermitsSource } from './energov-permits.js';

export const SITE: EnergovSite = {
  id: 'shakopee-permits',
  selfServiceUrl: 'https://shakopeemn-energovpub.tylerhost.net/apps/selfservice',
  tenant: 'ShakopeeMNProd',
  agencyId: 'city-shakopee',
  city: 'Shakopee',
  countyFips: '27139',
  pinDigits: 9,
  // The search's oldest issue date is 1985-08-20.
  firstIssueDate: '1985-01-01',
  sharedKeyPrefix: 'shakopee-energov',
};

export const shakopeePermits = energovPermitsSource(SITE);
