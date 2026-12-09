import { type CivicPlusSite, civicPlusBidsSource } from './civicplus-bids.js';

export const SOURCE_ID = 'lakeville-bids';
export const BASE_URL = 'https://www.lakevillemn.gov/';

export const SITE: CivicPlusSite = {
  id: SOURCE_ID,
  baseUrl: BASE_URL,
  agencyName: 'City of Lakeville',
  cityName: 'Lakeville',
  countyFips: '27037',
  // robots.txt sets Crawl-delay: 10.
  crawlDelayMs: 10_000,
  skip: () => false,
};

export const lakevilleBids = civicPlusBidsSource(SITE, 24).source;
