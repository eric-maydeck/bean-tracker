import { describe, it, expect } from 'vitest';
import { bqExportQuery, parseBqExport } from './bqExportUrl';

const parse = (s: string) => parseBqExport(new URLSearchParams(s));

describe('export to bq url state', () => {
  it('is bare by default and ignores junk, the download list included', () => {
    expect(parse('')).toEqual({ q: '' });
    expect(parse('list=abc&x=1')).toEqual({ q: '' });
    expect(bqExportQuery({ q: '' })).toBe('');
  });
  it('reads the name in any case and keeps the search text as typed', () => {
    expect(parse('Q=Halo%20Beriti')).toEqual({ q: 'Halo Beriti' });
  });
  it('round-trips', () => {
    for (const s of [{ q: '' }, { q: 'a & b=c' }, { q: 'Kenya' }]) expect(parse(bqExportQuery(s).slice(1))).toEqual(s);
  });
});
