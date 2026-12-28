import { pickOne, type ReadParams } from './pageUrlState';

// The bag review page's view state: `q` is the search, `from=setup` came from the setup wizard. Ticks are staged, never here.
export type ReviewUrl = { q: string; from?: 'setup' };

export function parseReview(p: ReadParams & Pick<URLSearchParams, 'forEach'>): ReviewUrl {
  const lower = new URLSearchParams();
  p.forEach((v, k) => lower.append(k.toLowerCase(), v)); // names in any case, too
  const from = pickOne(lower, 'from', ['setup'] as const);
  return { q: lower.get('q') ?? '', ...(from ? { from } : {}) };
}

export function reviewQuery(s: ReviewUrl): string {
  const p = new URLSearchParams();
  if (s.q) p.set('q', s.q);
  if (s.from) p.set('from', s.from);
  const qs = p.toString();
  return qs ? `?${qs}` : '';
}
