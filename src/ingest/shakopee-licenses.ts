import { type EnergovLicenseSite, energovLicensesSource } from './energov-licenses.js';
import { SITE as PERMITS } from './shakopee-permits.js';

export const SITE: EnergovLicenseSite = {
  id: 'shakopee-licenses',
  selfServiceUrl: PERMITS.selfServiceUrl,
  tenant: PERMITS.tenant,
  agencyId: PERMITS.agencyId,
  city: PERMITS.city,
  countyFips: PERMITS.countyFips,
  pinDigits: PERMITS.pinDigits,
  sharedKeyPrefix: PERMITS.sharedKeyPrefix,
  intervalHours: 24,
};

export const shakopeeLicenses = energovLicensesSource(SITE);
