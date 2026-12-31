import { describe, expect, it } from 'vitest';
import { brewHref, pairFor, samePair } from './pair';
import type { PickResult } from './types';

const held = { ref: 'dripper-v60', name: 'V60' };
const res = (pair?: PickResult['pair']): PickResult => ({ id: 1, via: 'normal', ...(pair && { pair }) });

describe('samePair', () => {
  it('goes by ref, and by name for a custom entry', () => {
    expect(samePair(held, { ...held, name: 'V60 (renamed)' })).toBe(true);
    expect(samePair({ name: 'Moka' }, { name: 'Moka' })).toBe(true);
    expect(samePair({ name: 'Moka' }, { name: 'Siphon' })).toBe(false);
    expect(samePair({ name: 'V60' }, held)).toBe(false);
    expect(samePair(undefined, undefined)).toBe(false);
  });
});

describe('pairFor', () => {
  it('is the held pick only when the result landed with it', () => {
    expect(pairFor(res(held), held)).toBe(held);
    expect(pairFor(res(held), undefined)).toBeUndefined();
    expect(pairFor(res(), held)).toBeUndefined();
    expect(pairFor(res({ ref: 'dripper-kalita', name: 'Kalita' }), held)).toBeUndefined();
    expect(pairFor(null, held)).toBeUndefined();
  });
});

describe('brewHref', () => {
  it('names the brewer as dripper=, or none', () => {
    expect(brewHref('guji', 'V60 & Co')).toBe('/coffees/guji/brew?dripper=V60+%26+Co');
    expect(brewHref('guji')).toBe('/coffees/guji/brew');
  });
});
