import { type AccelaSite, accelaPermitsSource } from './accela-permits.js';

export const SITE: AccelaSite = {
  id: 'maplewood-permits',
  acaUrl: 'https://aca-prod.accela.com/MAPLEWOOD',
  module: 'Building',
  agencyId: 'city-maplewood',
  city: 'Maplewood',
  countyFips: '27123',
  pinDigits: 12,
  // The oldest records were opened in January 1999; searches from 1995 to 1998 return none.
  firstOpenedDate: '1999-01-01',
};

export const maplewoodPermits = accelaPermitsSource(SITE);
