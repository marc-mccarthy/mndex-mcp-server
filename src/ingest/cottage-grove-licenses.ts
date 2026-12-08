import { SITE as PERMITS } from './cottage-grove-permits.js';
import { type EnergovLicenseSite, energovLicensesSource } from './energov-licenses.js';

export const SITE: EnergovLicenseSite = {
  id: 'cottage-grove-licenses',
  selfServiceUrl: PERMITS.selfServiceUrl,
  tenant: PERMITS.tenant,
  agencyId: PERMITS.agencyId,
  city: PERMITS.city,
  countyFips: PERMITS.countyFips,
  pinDigits: PERMITS.pinDigits,
  sharedKeyPrefix: PERMITS.sharedKeyPrefix,
  intervalHours: 24 * 7,
};

export const cottageGroveLicenses = energovLicensesSource(SITE);
