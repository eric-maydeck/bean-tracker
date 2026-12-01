import { pickOne } from '#lib/pageUrlState.ts';
import { pickHref } from '../pick/pickUrl';

// /on-deck view state: `show` (All/Caffeinated/Decaf) and `view` (Currently open is the default, so only `next` is explicit).
export const VIEWS = ['open', 'next'] as const;
export type OnDeckView = (typeof VIEWS)[number];
export const VIEW_LABEL: Record<OnDeckView, string> = { open: 'Currently open', next: 'Next up' };

export const parseOnDeckView = (p: URLSearchParams): 'next' | undefined => pickOne(p, 'view', ['next']);

export function onDeckParams(s: { show?: string; view?: 'next' }): URLSearchParams {
  const p = new URLSearchParams();
  if (s.show) p.set('show', s.show);
  if (s.view) p.set('view', s.view);
  return p;
}

/** Old on-deck `?view=pick&...` links: where they live now (every other param kept, `view` and `show` dropped), else null. */
export function pickRedirect(p: URLSearchParams): string | null {
  if (pickOne(p, 'view', ['pick']) !== 'pick') return null;
  const q = new URLSearchParams(p);
  q.delete('view');
  q.delete('show');
  return pickHref(q);
}
