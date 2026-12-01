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
