import { type EnergovSite, energovPermitsSource } from './energov-permits.js';

export const SITE: EnergovSite = {
  id: 'saint-paul-permits',
  selfServiceUrl: 'https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice',
  tenant: 'cityofstpaulmnprod',
  agencyId: 'city-saint-paul',
  city: 'Saint Paul',
  countyFips: '27123',
  pinDigits: 12,
  // Permits issued before PAULIE went live come from saint-paul-permits-open-data.
  firstIssueDate: '2025-07-01',
  sharedKeyPrefix: 'paulie',
};

export const saintPaulPermits = energovPermitsSource(SITE);
