import { describe, expect, it } from 'vitest';
import { closeDroppedAddresses, DROPPED_ADDRESS as M } from '../src/ingest/civicplus-bids.js';

describe('closeDroppedAddresses', () => {
  it('drops the address with the word left in front of it before punctuation, and leaves one space mid-sentence', () => {
    expect(closeDroppedAddresses(`Call 952-555-0100 or ${M}.`)).toBe('Call 952-555-0100.');
    expect(closeDroppedAddresses(`Email ${M}${M} for help.`)).toBe('Email for help.');
  });

  // Seen by reviewers in made-up input, no saved page yet: two addresses joined by "or", "and" or a comma.
  it('drops a list of addresses as one', () => {
    expect(closeDroppedAddresses(`Contact ${M} or ${M}.`)).toBe('Contact.');
    expect(closeDroppedAddresses(`Contact ${M}, ${M}.`)).toBe('Contact.');
    expect(closeDroppedAddresses(`Write to ${M} and ${M} for the plans.`)).toBe('Write to for the plans.');
  });

  it('leaves no space inside brackets or quotes, and no empty line where a line held only an address', () => {
    expect(closeDroppedAddresses(`Engineer [${M}] and clerk "${M}".`)).toBe('Engineer [] and clerk "".');
    expect(closeDroppedAddresses(`Line one\n${M}\nLine three`)).toBe('Line one\nLine three');
    expect(closeDroppedAddresses(`${M}\nLine two`)).toBe('Line two');
  });

  it('never touches text with no dropped address', () => {
    const text = 'Bids due at 2 p.m. or . as noted [ ] here.';
    expect(closeDroppedAddresses(text)).toBe(text);
    expect(closeDroppedAddresses('Para one\n\nPara two')).toBe('Para one\n\nPara two');
  });

  // Reviewers of the first T-066 change: a quote that opens the next words is not closing punctuation.
  it('keeps the space before a quote that opens the next words', () => {
    expect(closeDroppedAddresses(`Submit questions to ${M} "RFP Questions" in the subject line.`)).toBe(
      'Submit questions to "RFP Questions" in the subject line.',
    );
    expect(closeDroppedAddresses(`Email ${M} 'Bid 5' in the subject.`)).toBe("Email 'Bid 5' in the subject.");
  });

  it('drops lists joined by a comma and "and" or "or", in any case, and a comma left before an address', () => {
    expect(closeDroppedAddresses(`Contact ${M}, ${M}, and ${M}.`)).toBe('Contact.');
    expect(closeDroppedAddresses(`Contact ${M} OR ${M} for help.`)).toBe('Contact for help.');
    expect(closeDroppedAddresses(`Contact person: City Forester, (763) 717-2717, ${M}`)).toBe(
      'Contact person: City Forester, (763) 717-2717',
    );
  });
});
