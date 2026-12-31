// Plain tsc can't read types from .svelte files; svelte-check still checks these names against Icon's.
type NavIcon = 'coffee' | 'list-checks' | 'arrows-clockwise' | 'chart-bar' | 'gear' | 'drop' | 'book-open' | 'dice';
import { R, inAccount, linkable } from '#lib/paths.ts';
import { TAB_GROUPS, TABS, type Tab } from '#lib/insightsUrl.ts';

export type NavRow = { href: string; label: string; icon: NavIcon; bar?: string; children?: 'stats' };

export const MAIN_ROWS: readonly NavRow[] = [
  { href: R.coffees, label: 'Coffees', icon: 'coffee' },
  { href: R.onDeck, label: 'On Deck', icon: 'list-checks' },
  { href: R.pick, label: 'Pick for me', bar: 'Pick', icon: 'dice' },
  { href: R.subscriptions, label: 'Subscriptions', icon: 'arrows-clockwise' },
  { href: R.stats, label: 'Stats', icon: 'chart-bar', children: 'stats' },
  { href: R.gear, label: 'Gear', icon: 'gear' },
  { href: R.water, label: 'Water', icon: 'drop' },
  { href: R.recipes, label: 'Recipes', icon: 'book-open' }
];

// The rows a viewer can open: a hidden section's row is dropped (visible absent = all, off /users pages).
export const rowsFor = (visible: readonly string[] | undefined): NavRow[] => MAIN_ROWS.filter((r) => linkable(visible, r.href));

// The phone bottom bar's page slots (Menu is rendered separately; Account and Sign in live in the drawer).
export const PHONE_BAR: readonly string[] = [R.coffees, R.onDeck, R.pick, R.stats];

export const isCurrent = (href: string, pathname: string): boolean => pathname === href || pathname.startsWith(`${href}/`);

// The Account subpages: the menu panel's rows and the overview's tiles ('' is the overview itself, not a row).
// Icon names are Icon.svelte's (checked by svelte-check there, plain tsc can't read .svelte).
export type AccountSlug = 'profile' | 'privacy' | 'security' | 'time' | 'brewing' | 'ratings' | 'bean-conqueror' | 'data';
export const ACCOUNT_PAGES: readonly { slug: '' | AccountSlug; title: string; icon: 'user-circle' | 'globe' | 'lock' | 'sun' | 'coffee' | 'star' | 'arrow-down' | 'download-simple' }[] = [
  { slug: 'profile', title: 'Profile', icon: 'user-circle' },
  { slug: 'privacy', title: 'Privacy', icon: 'globe' },
  { slug: 'security', title: 'Sign-in and security', icon: 'lock' },
  { slug: 'time', title: 'Time and dates', icon: 'sun' },
  { slug: 'brewing', title: 'Brewing', icon: 'coffee' },
  { slug: 'ratings', title: 'Ratings', icon: 'star' },
  { slug: 'bean-conqueror', title: 'Bean Conqueror', icon: 'arrow-down' },
  { slug: 'data', title: 'Your data', icon: 'download-simple' }
];

/** The account pages to list; while an admin views as someone, sign-in and security is not theirs to open. */
export const accountPagesFor = (viewing: boolean) => (viewing ? ACCOUNT_PAGES.filter((p) => p.slug !== 'security') : ACCOUNT_PAGES);

// The panel a URL shows: Stats, Help and Account drill into their own page lists.
export const panelFor = (pathname: string): 'main' | 'stats' | 'help' | 'account' =>
  pathname === R.stats ? 'stats' : isCurrent('/help', pathname) ? 'help' : isCurrent(R.account, pathname) ? 'account' : 'main';

// The /stats view a URL names (case-insensitive; none or unknown = Overview, as the page renders it).
type UrlLike = { pathname: string; searchParams: { get(k: string): string | null } }; // URL, or page.url's read-only one
export const statsTabOf = (u: UrlLike): Tab => {
  const t = (u.searchParams.get('tab') ?? '').toLowerCase();
  return (TABS as readonly string[]).includes(t) ? (t as Tab) : 'overview';
};

// The /stats view a navigation is heading to (navigating.to), or null: a tapped view reads current while its data loads (#206).
export const pendingStatsTab = (to: UrlLike | null | undefined): Tab | null => (inAccount(to?.pathname ?? '') === R.stats ? statsTabOf(to!) : null);

// The Recaps group appears only while there is a recap to open.
// Costs hidden in stats: no Spend tab.
// No pour-over or immersion brews: no Pours tab.
export const statsGroups = (showRecaps: boolean, hideSpend = false, showPours = true): typeof TAB_GROUPS =>
  TAB_GROUPS.filter((g) => showRecaps || g.label !== 'Recaps').map((g) => (hideSpend || !showPours ? { ...g, tabs: g.tabs.filter((t) => !(hideSpend && t === 'spend') && !(!showPours && t === 'pours')) } : g));

// saved = the remembered /stats query (withoutDeepLinks(loadInsightsState(...))) or null.
export function statsViewHref(tab: Tab, saved: string | null): string {
  const rest = new URLSearchParams(saved ?? '');
  rest.delete('tab');
  // Overview is the default tab, so it is left out unless it is all that is left: a bare /stats would restore a remembered tab.
  const p = new URLSearchParams(tab === 'overview' && rest.size > 0 ? '' : { tab });
  for (const [k, v] of rest) p.append(k, v);
  return `${R.stats}?${p}`;
}

export const icon = (row: NavRow, current: boolean): NavIcon | `${NavIcon}-fill` => (current ? `${row.icon}-fill` : row.icon);
