import { type CivicPlusSite, civicPlusBidsSource } from './civicplus-bids.js';

export const SOURCE_ID = 'apple-valley-bids';
export const BASE_URL = 'https://www.applevalleymn.gov/';

export const SITE: CivicPlusSite = {
  id: SOURCE_ID,
  baseUrl: BASE_URL,
  agencyName: 'City of Apple Valley',
  cityName: 'Apple Valley',
  countyFips: '27037',
  // robots.txt sets Crawl-delay: 10.
  crawlDelayMs: 10_000,
  // Yearly notices naming the city website for transportation bids, not bids.
  skip: (bid) => bid.category === 'Bid Postings in Official Newspaper',
};

export const appleValleyBids = civicPlusBidsSource(SITE, 24).source;
