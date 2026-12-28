import { describe, it, expect } from 'vitest';
import { parseReview, reviewQuery } from './reviewUrl';

const parse = (s: string) => parseReview(new URLSearchParams(s));

describe('review url state', () => {
  it('is bare by default and ignores junk', () => {
    expect(parse('')).toEqual({ q: '' });
    expect(parse('from=elsewhere&x=1')).toEqual({ q: '' });
    expect(reviewQuery({ q: '' })).toBe('');
  });
  it('reads names and from in any case, and keeps the search text as typed', () => {
    expect(parse('FROM=Setup')).toEqual({ q: '', from: 'setup' });
    expect(parse('Q=Halo%20Beriti')).toEqual({ q: 'Halo Beriti' });
  });
  it('round-trips', () => {
    for (const s of [{ q: '' }, { q: 'a & b=c' }, { q: '', from: 'setup' as const }, { q: 'Kenya', from: 'setup' as const }]) {
      expect(parse(reviewQuery(s).slice(1))).toEqual(s);
    }
  });
});
