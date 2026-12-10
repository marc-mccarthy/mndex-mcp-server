import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env.js';
import { parseCsv } from '../src/ingest/csv.js';
import { createSourceFetch } from '../src/ingest/fetch.js';
import {
  agencyId,
  blankToNull,
  centralDate,
  contentHash,
  httpDateToIso,
  isBusinessName,
  isoSeconds,
  monthDateToIso,
  normalizeAddress,
  normalizeName,
  normalizePlace,
  renormalizeAddress,
  usDateTimeToIso,
  usDateToIso,
} from '../src/ingest/normalize.js';

function streamOf(chunks: string[]): ReadableStream<Uint8Array<ArrayBuffer>> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

async function records(chunks: string[]): Promise<string[][]> {
  const out: string[][] = [];
  for await (const record of parseCsv(streamOf(chunks))) out.push(record);
  return out;
}

describe('normalize', () => {
  it('normalizes names for matching', () => {
    expect(normalizeName('Example Builders, L.L.C.')).toBe('EXAMPLE BUILDERS');
    expect(normalizeName("O'Brien & Sons  Inc")).toBe('OBRIEN AND SONS');
    expect(normalizeName('ACME CO')).toBe('ACME');
    expect(normalizeName('...')).toBeNull();
    expect(normalizeName(null)).toBeNull();
  });

  it('drops a leading or trailing THE and every business suffix', () => {
    expect(normalizeName('SNELLING CO, THE')).toBe('SNELLING');
    expect(normalizeName('The Snelling Company')).toBe('SNELLING');
    expect(normalizeName('THE GARDENS AT FOLEY LLC')).toBe('GARDENS AT FOLEY');
    expect(normalizeName('Acme Co., Inc.')).toBe('ACME');
    expect(normalizeName('Veit & Company, Inc.')).toBe('VEIT');
    expect(normalizeName('Theatre Company')).toBe('THEATRE');
    expect(normalizeName('Gardens of the West')).toBe('GARDENS OF THE WEST');
    expect(normalizeName('THE')).toBe('THE');
    expect(normalizeName('The Company')).toBe('COMPANY');
  });

  it('joins single-letter initials, so dotted and spaced initials match', () => {
    expect(normalizeName('C.S. McCrossan Construction, Inc.')).toBe('CS MCCROSSAN CONSTRUCTION');
    expect(normalizeName('C. S. McCrossan Construction, Inc.')).toBe('CS MCCROSSAN CONSTRUCTION');
    expect(normalizeName('A B C Electric')).toBe('ABC ELECTRIC');
    expect(normalizeName('Jane Q Sample')).toBe('JANE Q SAMPLE');
    expect(normalizeName('Christopher W A Ludens')).toBe('CHRISTOPHER W A LUDENS');
    expect(normalizeName('A. B. C.')).toBe('ABC');
    expect(normalizeName('J & J Plumbing')).toBe('J AND J PLUMBING');
  });

  it('gives place names one form, with ST and ST. as SAINT', () => {
    for (const city of ['St. Paul', 'St Paul', 'Saint Paul', 'ST. PAUL', ' st.paul ']) expect(normalizePlace(city)).toBe('SAINT PAUL');
    expect(normalizePlace('ST. LOUIS PARK')).toBe('SAINT LOUIS PARK');
    expect(normalizePlace('North St. Paul')).toBe('NORTH SAINT PAUL');
    expect(normalizePlace('Lake St. Croix Beach')).toBe('LAKE SAINT CROIX BEACH');
    expect(normalizePlace('St. Louis')).toBe('SAINT LOUIS');
    expect(normalizePlace('Maple  Grove ')).toBe('MAPLE GROVE');
    expect(normalizePlace(' . ')).toBeNull();
    expect(normalizePlace(null)).toBeNull();
  });

  it('drops the unit from an address and folds its city', () => {
    expect(normalizeAddress('8888 Xylite St NE # 140', 'Blaine')).toBe('8888 XYLITE ST NE|BLAINE');
    expect(normalizeAddress('1000 Nicollet Mall #2ND FL', 'Minneapolis')).toBe('1000 NICOLLET MALL|MINNEAPOLIS');
    expect(normalizeAddress('1000 NICOLLET MALL 2ND FL', 'Minneapolis')).toBe('1000 NICOLLET MALL|MINNEAPOLIS');
    expect(normalizeAddress('7400 Metro Blvd Ste 150', 'Edina')).toBe('7400 METRO BLVD|EDINA');
    expect(normalizeAddress('3109 Florida Ave S', 'St. Louis Park')).toBe('3109 FLORIDA AVE S|SAINT LOUIS PARK');
    for (const unit of ['Suite #200', 'Apt #4', 'Unit # 2']) {
      expect(normalizeAddress(`100 Main St ${unit}`, 'Minneapolis')).toBe('100 MAIN ST|MINNEAPOLIS');
    }
    for (const unit of ['Apt 3', 'Unit 2', 'Suite 200', 'Ste. 200', 'Fl 2', 'Floor 3', 'Rm 100', 'Bldg B', 'Lot 12', 'Apartment 4B']) {
      expect(normalizeAddress(`55 5th St E, ${unit}`, 'Saint Paul')).toBe('55 5TH ST E|SAINT PAUL');
    }
  });

  it('keeps street words that only look like a unit', () => {
    expect(normalizeAddress('100 Unit Ave', 'Example')).toBe('100 UNIT AVE|EXAMPLE');
    expect(normalizeAddress('100 W Unit St', 'Example')).toBe('100 W UNIT ST|EXAMPLE');
    expect(normalizeAddress('100 Main St Apt', 'Example')).toBe('100 MAIN ST APT|EXAMPLE');
    expect(normalizeAddress('12 2nd Fl', 'Example')).toBe('12 2ND FL|EXAMPLE');
    expect(normalizeAddress('#5 Main St', 'Example')).toBe('5 MAIN ST|EXAMPLE');
    expect(normalizeAddress('County Road 42 Unit 5', 'Example')).toBe('COUNTY RD 42|EXAMPLE');
  });

  it('brings a stored address_norm to the current rules, finding a # unit from the raw address', () => {
    expect(renormalizeAddress('8888 XYLITE ST NE 140|BLAINE', '8888 Xylite St NE # 140')).toBe('8888 XYLITE ST NE|BLAINE');
    expect(renormalizeAddress('445 MINNESOTA ST STE 1312|SAINT PAUL', '445 MINNESOTA ST STE 1312')).toBe('445 MINNESOTA ST|SAINT PAUL');
    expect(renormalizeAddress('1900 CENTRACARE CIR|ST CLOUD', '1900 CENTRACARE CIR, #1, ST CLOUD, MN 56303')).toBe(
      '1900 CENTRACARE CIR|SAINT CLOUD',
    );
    expect(renormalizeAddress('10 MAIN ST 4|ST. PAUL', null)).toBe('10 MAIN ST 4|SAINT PAUL');
    expect(renormalizeAddress('1 MAIN ST', '1 Main St')).toBe('1 MAIN ST');
    expect(renormalizeAddress('1 MAIN ST|', '1 Main St')).toBe('1 MAIN ST|');
  });

  it('tells business names by their suffix', () => {
    expect(isBusinessName('Example Holdings, L.L.C.')).toBe(true);
    expect(isBusinessName('ACME CORPORATION')).toBe(true);
    expect(isBusinessName('JANE Q SAMPLE')).toBe(false);
  });

  it('normalizes addresses to USPS forms with the city', () => {
    expect(normalizeAddress('2715 Upper Afton Road East', 'Maplewood')).toBe('2715 UPPER AFTON RD E|MAPLEWOOD');
    expect(normalizeAddress('10390 Ranier La. North', 'Maple  Grove ')).toBe('10390 RANIER LN N|MAPLE GROVE');
    expect(normalizeAddress('1 Main St', null)).toBeNull();
    expect(normalizeAddress(null, 'Maplewood')).toBeNull();
    expect(normalizeAddress(' . ', 'Maplewood')).toBeNull();
    expect(normalizeAddress('1 Main St', ' ')).toBeNull();
  });

  it('trims and blanks values', () => {
    expect(blankToNull(' Sampleton ')).toBe('Sampleton');
    expect(blankToNull('  ')).toBeNull();
    expect(blankToNull(undefined)).toBeNull();
  });

  it('parses dates and times to ISO', () => {
    expect(usDateToIso('1/5/2015')).toBe('2015-01-05');
    expect(usDateToIso('2015-01-05')).toBeNull();
    expect(monthDateToIso('March 2, 2026')).toBe('2026-03-02');
    expect(monthDateToIso('Sept. 14, 2026')).toBe('2026-09-14');
    expect(monthDateToIso('Octember 2, 2026')).toBeNull();
    expect(monthDateToIso('3/2/2026')).toBeNull();
    expect(httpDateToIso('Sat, 05 Dec 2026 10:32:00 GMT')).toBe('2026-12-05T10:32:00Z');
    expect(httpDateToIso('not a date')).toBeNull();
    expect(httpDateToIso(null)).toBeNull();
    expect(isoSeconds(new Date('2026-12-06T15:00:00.123Z'))).toBe('2026-12-06T15:00:00Z');
  });

  it('turns agency names into agency ids', () => {
    expect(agencyId('Scott County, MN')).toBe('county-scott');
    expect(agencyId('City of Maple Grove')).toBe('city-maple-grove');
    expect(agencyId("St. Paul's Water District, MN")).toBe('st-pauls-water-district');
  });

  it('gives the Central-time calendar date of an instant', () => {
    expect(centralDate(new Date('2026-03-03T05:30:00Z'))).toBe('2026-03-02');
    expect(centralDate(new Date('2026-07-01T12:00:00Z'))).toBe('2026-07-01');
  });

  it('reads a Central wall-clock date and time as UTC', () => {
    expect(usDateTimeToIso('1/12/2027 2:00 PM')).toBe('2027-01-12T20:00:00Z');
    expect(usDateTimeToIso('7/1/2026 12:00 AM')).toBe('2026-07-01T05:00:00Z');
    expect(usDateTimeToIso(' 12/31/2026 12:30 pm ')).toBe('2026-12-31T18:30:00Z');
    expect(usDateTimeToIso('Upon Contract')).toBeNull();
  });

  it('hashes values to 16 hex characters, order-sensitive', async () => {
    const hash = await contentHash(['a', 1, null]);
    expect(hash).toMatch(/^[0-9a-f]{16}$/);
    expect(await contentHash(['a', 1, null])).toBe(hash);
    expect(await contentHash([1, 'a', null])).not.toBe(hash);
  });
});

describe('parseCsv', () => {
  it('reads quoted fields, escaped quotes, commas and newlines across chunks', async () => {
    expect(await records(['a,"b ""q"", c"\r\n"multi', '\nline",', '"x"\n\nlast,row'])).toEqual([
      ['a', 'b "q", c'],
      ['multi\nline', 'x'],
      ['last', 'row'],
    ]);
  });

  // Blaine's export, 2026-12-08: an inch mark inside an unquoted field.
  it('keeps a quote inside an unquoted field as text', async () => {
    expect(
      await records(['B26-04862,Plumbing - 1" Water Meter\r\nB26-04863,Plumbing - 1" Water Meter\r\nB26-04864,"Sink, Faucet"\r\n']),
    ).toEqual([
      ['B26-04862', 'Plumbing - 1" Water Meter'],
      ['B26-04863', 'Plumbing - 1" Water Meter'],
      ['B26-04864', 'Sink, Faucet'],
    ]);
  });

  it('ends a quoted field at the end of the stream', async () => {
    expect(await records(['"a",""'])).toEqual([['a', '']]);
    expect(await records(['a,'])).toEqual([['a', '']]);
    expect(await records([''])).toEqual([]);
  });

  it('cancels the stream when the reader stops early', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
      pull(controller) {
        controller.enqueue(new TextEncoder().encode('x\n'));
      },
      cancel,
    });
    for await (const record of parseCsv(body)) {
      expect(record).toEqual(['x']);
      break;
    }
    expect(cancel).toHaveBeenCalled();
  });
});

describe('createSourceFetch', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const env = (delay: string, agent?: string) => ({ SOURCE_REQUEST_DELAY_MS: delay, SOURCE_USER_AGENT: agent }) as unknown as Env;

  it('refuses a bad delay or an empty User-Agent', () => {
    expect(() => createSourceFetch(env('soon', 'MNdex'))).toThrow('SOURCE_REQUEST_DELAY_MS must be a number of milliseconds, got "soon"');
    expect(() => createSourceFetch(env('100', ' '))).toThrow('SOURCE_USER_AGENT is empty');
    expect(() => createSourceFetch(env('100'))).toThrow('SOURCE_USER_AGENT is empty');
  });

  it("never reads a source from Cloudflare's cache, so a reused export URL gives the site's current answer", async () => {
    const modes: (RequestCache | undefined)[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        modes.push(init.cache);
        return new Response('ok');
      }),
    );
    const sourceFetch = createSourceFetch(env('0', 'MNdex/0.1 (+owner)'));
    await sourceFetch('https://a.example/SearchExport.csv');
    await sourceFetch('https://a.example/report.pdf', { method: 'POST', cache: 'default' });
    expect(modes).toEqual(['no-store', 'no-store']);
  });

  it('sends the User-Agent and waits the delay between two requests to one host', async () => {
    vi.useFakeTimers({ now: 0 });
    const calls: { url: string; agent: string | null; at: number }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, agent: new Headers(init.headers).get('User-Agent'), at: Date.now() });
        return new Response('ok');
      }),
    );
    const sourceFetch = createSourceFetch(env('1000', 'MNdex/0.1 (+owner)'));
    await sourceFetch('https://a.example/1', { headers: { 'If-None-Match': '"x"' } });
    await sourceFetch('https://b.example/1');
    const third = sourceFetch('https://a.example/2');
    await vi.advanceTimersByTimeAsync(1000);
    await third;
    vi.setSystemTime(5000);
    await sourceFetch('https://a.example/3');
    expect(calls).toEqual([
      { url: 'https://a.example/1', agent: 'MNdex/0.1 (+owner)', at: 0 },
      { url: 'https://b.example/1', agent: 'MNdex/0.1 (+owner)', at: 0 },
      { url: 'https://a.example/2', agent: 'MNdex/0.1 (+owner)', at: 1000 },
      { url: 'https://a.example/3', agent: 'MNdex/0.1 (+owner)', at: 5000 },
    ]);
  });

  it('adds a Firefox token for Oracle BI and drops the Mozilla/5.0 (compatible) wrapper for Eagan', async () => {
    const agents: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        agents.push(new Headers(init.headers).get('User-Agent') as string);
        return new Response('ok');
      }),
    );
    const wrapped = createSourceFetch(env('0', 'Mozilla/5.0 (compatible; MNdex/1.0; +owner)'));
    await wrapped('https://transparency.systems.state.mn.us/analytics/x');
    await wrapped('https://cityofeagan.com/rfp');
    await wrapped('https://www.cityofeagan.com/rfp');
    await wrapped('https://a.example/1');
    const plain = createSourceFetch(env('0', 'MNdex/1.0 (+owner)'));
    await plain('https://cityofeagan.com/rfp');
    await createSourceFetch(env('0', 'Mozilla/5.0 (compatible; MNdex/1.0)'))('https://cityofeagan.com/rfp');
    await createSourceFetch(env('0', 'Mozilla/5.0 (compatible; MNdex/1.0; )'))('https://cityofeagan.com/rfp');
    await createSourceFetch(env('0', 'Mozilla/5.0 (compatible; MNdex/1.0)'))('https://evilcityofeagan.com/rfp');
    expect(agents).toEqual([
      'Mozilla/5.0 (compatible; MNdex/1.0; +owner) Firefox/156.0',
      'MNdex/1.0 (+owner)',
      'MNdex/1.0 (+owner)',
      'Mozilla/5.0 (compatible; MNdex/1.0; +owner)',
      'MNdex/1.0 (+owner)',
      'MNdex/1.0',
      'MNdex/1.0',
      'Mozilla/5.0 (compatible; MNdex/1.0)',
    ]);
  });

  it('tries a request once more after a dropped connection, waiting at least two seconds', async () => {
    vi.useFakeTimers({ now: 0 });
    const calls: number[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls.push(Date.now());
        if (calls.length === 1) throw new Error('Network connection lost.');
        return new Response('ok');
      }),
    );
    const sourceFetch = createSourceFetch(env('1000', 'MNdex'));
    const answer = sourceFetch('https://a.example/1', { method: 'POST', body: 'x=1' });
    await vi.advanceTimersByTimeAsync(2000);
    expect(await (await answer).text()).toBe('ok');
    expect(calls).toEqual([0, 2000]);
    const next = sourceFetch('https://a.example/2');
    await vi.advanceTimersByTimeAsync(1000);
    await next;
    expect(calls).toEqual([0, 2000, 3000]);
  });

  it('fails when the second try drops too, and never retries a timeout', async () => {
    vi.useFakeTimers({ now: 0 });
    let tries = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        tries += 1;
        if (url.endsWith('/slow')) throw new DOMException('The operation timed out.', 'TimeoutError');
        throw new Error('Network connection lost.');
      }),
    );
    const sourceFetch = createSourceFetch(env('0', 'MNdex'));
    await expect(sourceFetch('https://a.example/slow')).rejects.toThrow('The operation timed out.');
    expect(tries).toBe(1);
    const lost = expect(sourceFetch('https://a.example/gone')).rejects.toThrow('Network connection lost.');
    await vi.advanceTimersByTimeAsync(2000);
    await lost;
    expect(tries).toBe(3);
  });
});
