import { describe, expect, it } from 'vitest';
import {
  BadRecord,
  countRead,
  readEach,
  readOne,
  readOneAsync,
  readOrRetry,
  type Skips,
  skip,
  skipWarning,
  tooManySkipped,
} from '../src/ingest/skips.js';

const bad = (reason: string) => () => {
  throw new BadRecord(reason);
};

describe('skips', () => {
  it('counts each record read, and each one that throws BadRecord as skipped with the first reason', async () => {
    const holder: { skips?: Skips } = {};
    expect(readOne(holder, () => 'a')).toBe('a');
    expect(readOne(holder, bad('x: first'))).toBeUndefined();
    expect(await readOneAsync(holder, async () => 'b')).toBe('b');
    expect(await readOneAsync(holder, async () => bad('x: second')())).toBeUndefined();
    skip(holder, 'x: third');
    expect(holder.skips).toEqual({ checked: 5, skipped: 3, first: 'x: first' });
    expect(tooManySkipped(holder.skips as Skips)).toBe(true);
  });

  it('counts records read without readOne, so one skip among them is not most of the run', () => {
    const holder: { skips?: Skips } = {};
    countRead(holder);
    countRead(holder, 2);
    skip(holder, 'x: one');
    expect(holder.skips).toEqual({ checked: 4, skipped: 1, first: 'x: one' });
    expect(tooManySkipped(holder.skips as Skips)).toBe(false);
  });

  it('keeps an unreadable report on the cursor for the next pass, and counts only a repeat failure as read too', async () => {
    const holder: { skips?: Skips } = {};
    const cursor: { skipped?: string[] } = {};
    expect(await readOrRetry(holder, cursor, 'a', async () => bad('x: a')())).toBeUndefined();
    expect(cursor.skipped).toEqual(['a']);
    expect(holder.skips).toEqual({ checked: 1, skipped: 1, first: 'x: a' });
    expect(await readOrRetry(holder, cursor, 'b', async () => bad('x: b')())).toBeUndefined();
    expect(await readOrRetry(holder, cursor, 'a', async () => bad('x: a')())).toBeUndefined();
    expect(cursor.skipped).toEqual(['b', 'a']);
    expect(holder.skips).toEqual({ checked: 4, skipped: 3, first: 'x: a' });
    expect(await readOrRetry(holder, cursor, 'c', async () => 'c')).toBe('c');
    expect(await readOrRetry(holder, cursor, 'a', async () => 'a')).toBe('a');
    expect(cursor.skipped).toEqual(['b']);
    expect(await readOrRetry(holder, cursor, 'b', async () => 'b')).toBe('b');
    expect(JSON.stringify(cursor)).toBe('{}');
    await expect(readOrRetry(holder, cursor, 'd', async () => Promise.reject(new Error('HTTP 503')))).rejects.toThrow('HTTP 503');
    expect(holder.skips).toEqual({ checked: 8, skipped: 3, first: 'x: a' });
  });

  it('lets any other error fail the source', async () => {
    const boom = () => {
      throw new Error('HTTP 503');
    };
    expect(() => readOne({}, boom)).toThrow('HTTP 503');
    await expect(readOneAsync({}, async () => boom())).rejects.toThrow('HTTP 503');
    expect(() => readEach({}, [1], boom)).toThrow('HTTP 503');
  });

  it('reads a batch, keeping what it could read, and refuses one that is mostly unreadable', () => {
    const holder: { skips?: Skips } = {};
    const half = (n: number) => {
      if (n % 2 === 0) throw new BadRecord(`x: ${n} is even`);
      return n;
    };
    expect(readEach(holder, [1, 2, 3], half)).toEqual([1, 3]);
    expect(readEach(holder, [], half)).toEqual([]);
    expect(holder.skips).toEqual({ checked: 3, skipped: 1, first: 'x: 2 is even' });
    expect(() => readEach(holder, [2, 3, 4], half)).toThrow(
      new BadRecord('2 of 3 records could not be read, more than half; the first: x: 2 is even'),
    );
    expect(holder.skips).toEqual({ checked: 3, skipped: 1, first: 'x: 2 is even' });
  });

  it('skips a whole file when most of its rows cannot be read', async () => {
    const holder: { skips?: Skips } = {};
    const rows = await readOneAsync(holder, async () => readEach(holder, [2], bad('x: row')));
    expect(rows).toBeUndefined();
    expect(holder.skips).toEqual({ checked: 1, skipped: 1, first: '1 of 1 records could not be read, more than half; the first: x: row' });
  });

  it('warns with the count and the first reason, cut short', () => {
    expect(skipWarning({ checked: 4, skipped: 0, first: null })).toBeNull();
    expect(skipWarning({ checked: 4, skipped: 1, first: 'x: short' })).toBe('1 skipped; the first: x: short');
    expect(skipWarning({ checked: 4, skipped: 2, first: 'y'.repeat(300) })).toBe(`2 skipped; the first: ${'y'.repeat(199)}…`);
    expect(tooManySkipped({ checked: 4, skipped: 2, first: 'x' })).toBe(false);
  });
});
