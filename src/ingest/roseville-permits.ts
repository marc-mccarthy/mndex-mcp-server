import { type AccelaSite, accelaPermitsSource } from './accela-permits.js';

export const SITE: AccelaSite = {
  id: 'roseville-permits',
  acaUrl: 'https://aca-prod.accela.com/ROSEVILLE_MN',
  module: 'Building',
  agencyId: 'city-roseville',
  city: 'Roseville',
  countyFips: '27123',
  pinDigits: 12,
  firstOpenedDate: '1995-01-01',
};

export const rosevillePermits = accelaPermitsSource(SITE);
