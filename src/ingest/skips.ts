// A record a loader cannot read. The loader skips and counts it, and the rest of the source goes on.
export class BadRecord extends Error {}

export interface Skips {
  checked: number;
  skipped: number;
  first: string | null;
}

const WARNING_CHARS = 200;

export function newSkips(): Skips {
  return { checked: 0, skipped: 0, first: null };
}

function skipsOf(holder: { skips?: Skips }): Skips {
  holder.skips ??= newSkips();
  return holder.skips;
}

function count(skips: Skips, error: unknown): void {
  if (!(error instanceof BadRecord)) throw error;
  skips.skipped += 1;
  skips.first ??= error.message;
}

// One record: what `read` returns, or undefined when it throws BadRecord. Any other error still fails the source.
export function readOne<R>(holder: { skips?: Skips }, read: () => R): R | undefined {
  const skips = skipsOf(holder);
  skips.checked += 1;
  try {
    return read();
  } catch (error) {
    count(skips, error);
    return undefined;
  }
}

export async function readOneAsync<R>(holder: { skips?: Skips }, read: () => Promise<R>): Promise<R | undefined> {
  const skips = skipsOf(holder);
  skips.checked += 1;
  try {
    return await read();
  } catch (error) {
    count(skips, error);
    return undefined;
  }
}

export function tooManyMessage(skipped: number, checked: number, first: string | null): string {
  return `${skipped} of ${checked} records could not be read, more than half; the first: ${first}`;
}

// Every record of one listing, page or file. More than half of them unreadable means the layout changed, so it throws
// before the loader writes or removes anything; inside readOne, that skips the whole file instead.
export function readEach<T, R>(holder: { skips?: Skips }, records: readonly T[], read: (record: T) => R): R[] {
  const batch = newSkips();
  const values: R[] = [];
  for (const record of records) {
    batch.checked += 1;
    try {
      values.push(read(record));
    } catch (error) {
      count(batch, error);
    }
  }
  if (tooManySkipped(batch)) throw new BadRecord(tooManyMessage(batch.skipped, batch.checked, batch.first));
  const skips = skipsOf(holder);
  skips.checked += batch.checked;
  skips.skipped += batch.skipped;
  skips.first ??= batch.first;
  return values;
}

// A run that could not read more than half of the records it looked at fails, so a changed source stays visible.
export function tooManySkipped(skips: Skips): boolean {
  return skips.skipped * 2 > skips.checked;
}

// The first reason and the count, short enough for mndex_status.
export function skipWarning(skips: Skips): string | null {
  if (skips.skipped === 0) return null;
  const first = String(skips.first);
  const short = first.length > WARNING_CHARS ? `${first.slice(0, WARNING_CHARS - 1)}…` : first;
  return `${skips.skipped} skipped; the first: ${short}`;
}

// Records read without readOne, counted so a few skips among many reads never look like a changed layout.
export function countRead(holder: { skips?: Skips }, records = 1): void {
  skipsOf(holder).checked += records;
}

// A record the loader knows it cannot read without trying, counted like one that failed.
export function skip(holder: { skips?: Skips }, reason: string): void {
  readOne(holder, () => {
    throw new BadRecord(reason);
  });
}
