// Per-account page paths (#153). `home` is `/users/<name>` (root layout data); `R` names the account-relative paths
// that data helpers return and components wrap with at(home, …). Client-safe: no server imports.
export const R = {
  account: '/account', coffees: '/coffees', gear: '/gear', onDeck: '/on-deck', pick: '/pick', recaps: '/recaps',
  recipes: '/recipes', shots: '/shots', stats: '/stats', subscriptions: '/subscriptions', water: '/water'
} as const;

/** A path inside `home`: at('/users/a', '/stats?x=1') -> '/users/a/stats?x=1'; at('/users/a', '/') -> '/users/a'. */
export function at(home: string, path: string): string {
  return path === '/' ? home || '/' : home + path;
}

/** A stored alert link: account-relative paths gain the account prefix, absolute URLs stay as they are. */
export function alertHref(home: string, href: string): string {
  return href.startsWith('/') && !href.startsWith('//') ? at(home, href) : href;
}

/** A pathname below /users/<name> (`/users/a/stats` -> `/stats`, `/users/a` -> `/`); other paths unchanged. */
export function inAccount(pathname: string): string {
  const m = /^\/users\/[^/]+(\/.*)?$/.exec(pathname);
  return m ? (m[1] ?? '/') : pathname;
}

export type Section = 'coffees' | 'stats' | 'recaps' | 'recipes' | 'water' | 'gear' | 'pick';

/** The section each first path segment belongs to (also `api/<seg>`); segments not listed are owner-only or public. */
export const SECTION_OF: Record<string, Section> = {
  coffees: 'coffees', 'on-deck': 'coffees', subscriptions: 'coffees', shots: 'coffees',
  stats: 'stats', recaps: 'recaps', recipes: 'recipes', water: 'water', gear: 'gear', pick: 'pick'
};

/** The same section of the signed-in account's own pages (#272): their Stats -> your Stats, one coffee of theirs -> your Coffees. */
export function mineHref(accountHome: string, pathname: string): string {
  const seg = inAccount(pathname).split('/')[1];
  return at(accountHome, Object.hasOwn(SECTION_OF, seg) && seg !== 'shots' ? `/${seg}` : R.coffees); // /shots has no page of its own
}

/** Whether a link to `path` (account-relative or under /users/<name>) may be shown: `visible` absent (off /users pages) means all. */
export function linkable(visible: readonly string[] | undefined, path: string | null | undefined): boolean {
  if (!visible || !path) return true;
  const section = SECTION_OF[inAccount(path).split(/[/?#]/).filter(Boolean)[0]];
  return !section || visible.includes(section);
}
