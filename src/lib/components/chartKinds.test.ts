import { describe, expect, it } from 'vitest';
import { categoriesRows, fitLines, pairRows, pairWidth } from './chartKinds';

const m = (s: string) => s.length;

describe('categoriesRows', () => {
  it('switches to rows past the upright max, lower on narrow tiles', () => {
    expect(categoriesRows(7, 900)).toBe(false);
    expect(categoriesRows(8, 900)).toBe(true);
    expect(categoriesRows(5, 400)).toBe(false);
    expect(categoriesRows(6, 400)).toBe(true);
    // Brewing: a phone tile's chart box is 414px, a 1280px desktop 2-column tile's 460px.
    expect(categoriesRows(6, 414)).toBe(true);
    expect(categoriesRows(7, 460)).toBe(false);
  });
});

describe('pairWidth', () => {
  it('takes the narrowest measured tile, wide until measured', () => {
    expect(pairWidth([430, 900])).toBe(430);
    expect(pairWidth([0, undefined])).toBe(Infinity);
    expect(pairRows([7, 3], pairWidth([430, 900]))).toBe(true);
  });
});

describe('pairRows', () => {
  it('ignores an empty partner', () => {
    expect(pairRows([3, 0], 900)).toBe(false);
    expect(pairRows([], 900)).toBe(false);
    expect(pairRows([11, 4], 900)).toBe(true);
  });
});

describe('fitLines', () => {
  it('returns one line when it fits', () => expect(fitLines('Washed', 10, m)).toEqual(['Washed']));
  it('wraps and ellipsizes the last line', () => {
    expect(fitLines('Extended Ferment Washed', 10, m)).toEqual(['Extended', 'Ferment W…']);
  });
  it('breaks an unspaced word', () => {
    const r = fitLines('Lotus-Ultralight-Mg+K(880mL)', 8, m);
    expect(r).toHaveLength(2);
    r.forEach((l) => expect(l.length).toBeLessThanOrEqual(8));
    expect(r[1].endsWith('…')).toBe(true);
  });
  it('keeps a final line that fits exactly', () => {
    expect(fitLines('aaa bbbbbbbbbb', 10, m)).toEqual(['aaa', 'bbbbbbbbbb']);
  });
  it('trims leading whitespace', () => expect(fitLines('  Washed', 10, m)).toEqual(['Washed']));
  it('honours lines = 1', () => {
    const r = fitLines('Anaerobic Natural', 9, m, 1);
    expect(r).toHaveLength(1);
    expect(r[0].endsWith('…')).toBe(true);
  });
});
