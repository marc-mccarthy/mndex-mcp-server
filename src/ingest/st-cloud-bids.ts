import { type CivicPlusSite, civicPlusBidsSource } from './civicplus-bids.js';

export const SOURCE_ID = 'st-cloud-bids';
export const BASE_URL = 'https://www.ci.stcloud.mn.us/';

export const SITE: CivicPlusSite = {
  id: SOURCE_ID,
  baseUrl: BASE_URL,
  agencyName: 'City of St. Cloud',
  cityName: 'St. Cloud',
  countyFips: '27145',
  // robots.txt sets Crawl-delay: 10.
  crawlDelayMs: 10_000,
  skip: () => false,
};

export const stCloudBids = civicPlusBidsSource(SITE, 24).source;
