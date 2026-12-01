import { getSharedDb } from './sharedDb.ts';
import { ownerUsername } from './accounts.ts';
// URL shapes for per-account pages (#153): /users/<name>/…, the old root paths that moved there, and which section a path belongs to.
export type Section = 'coffees' | 'stats' | 'recaps' | 'recipes' | 'water' | 'gear' | 'pick';

/** First segments (and `api/<x>` forms) that moved under /users/<name>/. */
export const MOVED: readonly string[] = [
  'account', 'coffees', 'gear', 'on-deck', 'pick', 'recaps', 'recipes', 'shots', 'stats', 'subscriptions', 'water',
  'api/alerts', 'api/coffees', 'api/gear', 'api/pick', 'api/recaps', 'api/subscriptions'
];

export function parseAccountPath(pathname: string): { username: string; rest: string } | null {
  const m = /^\/users\/([^/]+)(\/.*)?$/.exec(pathname);
  return m ? { username: m[1], rest: m[2] ?? '/' } : null;
}

/** Where an old per-account path now lives, or null when it never moved. */
export function legacyTarget(pathname: string, search: string, owner: string): string | null {
  const hit = MOVED.some((p) => pathname === `/${p}` || pathname.startsWith(`/${p}/`));
  return hit ? `/users/${owner}${pathname}${search}` : null;
}

const SECTION_OF: Record<string, Section> = {
  coffees: 'coffees', 'on-deck': 'coffees', subscriptions: 'coffees', shots: 'coffees',
  stats: 'stats', recaps: 'recaps', recipes: 'recipes', water: 'water', gear: 'gear', pick: 'pick'
};

/** `rest` is the path below /users/<name>. 'owner-only' = visible only to canEdit; unknown names fail closed. */
export function sectionOf(rest: string): Section | 'owner-only' | 'public' {
  const [first, second] = rest.split('/').filter(Boolean);
  if (first === undefined || first === 'img') return 'public';
  if (first === 'api') return second === 'alerts' || second === 'recaps' ? 'owner-only' : (SECTION_OF[second] ?? 'owner-only');
  return SECTION_OF[first] ?? 'owner-only';
}

/** The username in a Basic Authorization header (Bean Conqueror's upload names its account there), or null. */
export function basicUsername(authorization: string | null): string | null {
  const m = authorization && /^Basic (\S+)$/i.exec(authorization);
  const decoded = m ? Buffer.from(m[1], 'base64').toString('utf8') : '';
  const i = decoded.indexOf(':');
  return i > 0 ? decoded.slice(0, i) : null;
}

/** Where "home" goes: the page's account, else the signed-in account's, else the owner's ('' before first-run setup, so `${home}/x` is still a root path, never `//x`). */
export function homeOf(locals: App.Locals): string {
  try {
    return `/users/${locals.target?.username ?? locals.account?.username ?? ownerUsername(getSharedDb())}`;
  } catch {
    return '';
  }
}
