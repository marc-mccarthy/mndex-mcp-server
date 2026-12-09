import { type CivicPlusSite, civicPlusBidsSource } from './civicplus-bids.js';

export const SOURCE_ID = 'blaine-bids';
export const BASE_URL = 'https://www.blainemn.gov/';

export const SITE: CivicPlusSite = {
  id: SOURCE_ID,
  baseUrl: BASE_URL,
  agencyName: 'City of Blaine',
  cityName: 'Blaine',
  countyFips: '27003',
  // robots.txt sets Crawl-delay: 10.
  crawlDelayMs: 10_000,
  skip: () => false,
};

export const blaineBids = civicPlusBidsSource(SITE, 24).source;
