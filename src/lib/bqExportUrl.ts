import type { ReadParams } from './pageUrlState';

// The Export to BQ page's view state: `q` is the search. Ticks are staged, never here.
export type BqExportUrl = { q: string };

export function parseBqExport(p: ReadParams & globalThis.Pick<URLSearchParams, 'forEach'>): BqExportUrl {
  let q = '';
  p.forEach((v, k) => { if (k.toLowerCase() === 'q') q = v; }); // the name in any case
  return { q };
}

export function bqExportQuery(s: BqExportUrl): string {
  return s.q ? `?${new URLSearchParams({ q: s.q })}` : '';
}
