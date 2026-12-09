import { type Bidder, type CivicPlusSite, civicPlusBidsSource, type ParsedAward } from './civicplus-bids.js';
import { monthDateToIso } from './normalize.js';

export const SOURCE_ID = 'maple-grove-bids';
export const BASE_URL = 'https://www.maplegrovemn.gov/';

const DATE = '([A-Z][a-z]{2,8}\\.? \\d{1,2}, \\d{4})';
const AWARDED_ON = new RegExp(`\\bAt their ${DATE} meeting\\b`);
// `... awarded a contract to Park Construction Company.` or `... to S.R. Weidema, Inc. in the amount of $2,295,175.38.`
const AWARD = /\bawarded a contract to (.+?)(?: in the amount of \$([\d,]+(?:\.\d{1,2})?))?\.?(?=\s+(?:Bids?|Apparent|The)\b|$)/;
const OPENED_ON = new RegExp(`\\b(?:bid opening was|bid results of|bids were opened(?: on)?) ${DATE}`, 'i');
// `1 Park Construction Company $6,075,483.76`, with or without the rank.
const BIDDER = /^(?:(\d{1,2})\.?\s+)?(.+?)\s*\$([\d,]+(?:\.\d{1,2})?)$/;
const ABBREVIATION_END = /\b(?:Inc|Co|Corp|Ltd|Bros|Jr|Sr)$/;

function cents(amount: string): number {
  return Math.round(Number(amount.replace(/,/g, '')) * 100);
}

function readBidders(lines: string[]): Bidder[] {
  const start = lines.findIndex((line) => /\bresults\b/i.test(line));
  if (start === -1) return [];
  const bidders: Bidder[] = [];
  for (const line of lines.slice(start + 1)) {
    const match = BIDDER.exec(line);
    if (match === null) continue;
    const name = match[2].replace(/[\s:,-]+$/, '');
    if (name === '' || /estimate/i.test(name)) continue;
    bidders.push({ rank: match[1] === undefined ? null : Number(match[1]), name, cents: cents(match[3]) });
  }
  return bidders;
}

// The award sentence, the bid opening date and the bidder lines from an awarded bid's description.
export function parseAward(description: string): ParsedAward | null {
  const lines = description.split('\n');
  const line = lines.find((text) => AWARD.test(text));
  if (line === undefined) return null;
  const match = AWARD.exec(line) as RegExpExecArray;
  const name = match[1].trim();
  const awardedOn = AWARDED_ON.exec(line)?.[1];
  const openedOn = OPENED_ON.exec(description)?.[1];
  return {
    awardee: ABBREVIATION_END.test(name) ? `${name}.` : name,
    awardCents: match[2] === undefined ? null : cents(match[2]),
    awardedOn: awardedOn === undefined ? null : monthDateToIso(awardedOn),
    bidOpenedOn: openedOn === undefined ? null : monthDateToIso(openedOn),
    text: line.slice(0, match.index + match[0].length).trim(),
    bidders: readBidders(lines),
  };
}

export const SITE: CivicPlusSite = {
  id: SOURCE_ID,
  baseUrl: BASE_URL,
  agencyName: 'City of Maple Grove',
  cityName: 'Maple Grove',
  countyFips: '27053',
  // robots.txt sets Crawl-delay: 10.
  crawlDelayMs: 10_000,
  skip: () => false,
  // About 20 bids, so a pass of every detail page takes about 3 minutes.
  readEveryBid: true,
  bidNumber: (title) => /^(\d{2}-\d{2,3})\s+-\s/.exec(title)?.[1] ?? null,
  award: parseAward,
};

export const mapleGroveBids = civicPlusBidsSource(SITE, 24).source;
