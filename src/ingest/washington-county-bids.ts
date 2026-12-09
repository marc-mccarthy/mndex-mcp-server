import { type CivicPlusSite, civicPlusBidsSource } from './civicplus-bids.js';

export const SOURCE_ID = 'washington-county-bids';
export const BASE_URL = 'https://washingtoncountymn.gov/';

export const SITE: CivicPlusSite = {
  id: SOURCE_ID,
  baseUrl: BASE_URL,
  agencyName: 'Washington County',
  cityName: null,
  countyFips: '27163',
  // robots.txt sets Crawl-delay: 10.
  crawlDelayMs: 10_000,
  // Vendor notices and equipment auctions (Minn. Stat. 373.01, sold on mnbid.mn.gov) are not solicitations.
  skip: (bid) => bid.category === 'Vendor Information' || /^Equipment for Auction\b/i.test(bid.title),
};

export const washingtonCountyBids = civicPlusBidsSource(SITE, 24).source;
