import type { LayoutServerLoad } from './$types';
import { getDb, getLastDeployed, getDisplayZone, getDateFormat } from '#lib/server/db.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { getAccount } from '#lib/server/accounts.ts';
import { getActiveAlerts } from '#lib/server/alerts.ts';
import { nameColor } from '#lib/nameColor.ts';
import { siteFor } from '#lib/server/siteConfig.ts';
import { DEFAULT_DATE_FORMAT, brewingZone } from '#lib/localDate.ts';
import { resolveDisplayZone } from '#lib/displayZone.ts';
import { localToday } from '#lib/server/localToday.ts';
import { ensureRecapAlerts, recapReadyYear } from '#lib/server/recaps/store.ts';
import { coverTone } from '#lib/server/recaps/select.ts';
import { hiddenCosts } from '#lib/server/costHiding.ts';
import { hasRecaps } from '#lib/server/recaps/recap.ts';
import { helpGroups } from '#lib/help.ts';
import { guides } from '#lib/server/guides.ts';
import { accountBrewerFacts } from '#lib/server/insights/facts.ts';
import { pourType } from '#lib/insightsUrl.ts';
import { homeOf } from '#lib/server/accountRoute.ts';
import { version } from '../../package.json';

export const load: LayoutServerLoad = ({ locals, url, cookies, params }) => {
  params.username; // rerun when the account in the url changes (the shared defaults and the account data differ)
  const lastDeployed = getLastDeployed();
  const base = {
    canEdit: locals.canEdit, canSeePrivate: locals.canSeePrivate, signedIn: !!locals.account, isAdmin: locals.account?.role === 'owner' || locals.account?.role === 'admin', version, site: siteFor(url.host), brewingZone: brewingZone(), lastDeployed,
    // The sidebar's remembered collapse (cookie, so the first render has the right width); null = CSS decides by width.
    nav: ((v): 'collapsed' | 'expanded' | null => (v === 'collapsed' || v === 'expanded' ? v : null))(cookies.get('nav')),
    helpNav: helpGroups(guides), // the Help panel's page list
    // Set while an admin views as another account: the bar and the hidden controls read it.
    viewingAs: locals.actingAdmin && locals.account ? { name: locals.account.displayName ?? locals.account.username, username: locals.account.username } : null,
    // Set while signed in on someone else's pages (#272); viewing as someone has its own bar. A section they hide shows only the username already in the url.
    visiting: locals.account && locals.target && !locals.actingAdmin && locals.account.id !== locals.target.id
      ? { name: (!locals.sectionBlocked && getAccount(getSharedDb(), locals.target.id)?.displayName) || locals.target.username } : null,
    // Where "home" goes: the page's account, else the signed-in account's, else the owner's.
    home: homeOf(locals),
    // The signed-in account's own page (the Account link), whatever account the page shows.
    accountHome: locals.account ? `/users/${locals.account.username}` : null
  };
  // Pages off /users/<name> have no account, and a blocked section (the 403 page) must not ship the account's data: safe defaults.
  if (!locals.target || locals.sectionBlocked)
    return { ...base, visible: locals.target ? [...locals.target.visible] : undefined, lastUpdated: lastDeployed, alerts: [], coloredNames: [] as string[], recapReady: null, recapTone: null, recapsTab: false, hideStatsCosts: false, statsPours: true,
      displayZone: resolveDisplayZone({ signedIn: false, setting: 'browser', cookie: cookies.get('tz') ?? null }), dateFormat: DEFAULT_DATE_FORMAT };
  const db = getDb();
  const row = db
    .prepare(
      `SELECT MAX(updated_at) as dataUpdated FROM (
        SELECT updated_at FROM coffees
        UNION ALL
        SELECT updated_at FROM subscriptions
      )`
    )
    .get() as { dataUpdated: string | null };
  const lastUpdated = [row.dataUpdated, lastDeployed].filter((v): v is string => v != null).sort().at(-1) ?? null;
  ensureRecapAlerts(db, localToday(), locals.canEdit);
  const alerts = locals.canEdit ? getActiveAlerts(db) : [];
  // Coffee names in a keyword color, for CoffeeName's `text` mode (names inside headlines, labels and tips).
  // ponytail: scans every name per request (a few hundred rows); filter in SQL if that ever shows up in timings.
  const names = db.prepare('SELECT coffee_name AS n FROM coffees UNION SELECT name FROM beanconqueror_beans').all() as { n: string }[];
  const coloredNames = names.map((r) => r.n).filter((n) => nameColor(n));
  const recapReady = recapReadyYear(db, localToday(), locals.canEdit); // canEdit: the banner posts to a canEdit-only endpoint
  return { ...base, lastUpdated, alerts, coloredNames, recapReady, recapTone: recapReady ? coverTone(recapReady) : null,
    displayZone: resolveDisplayZone({ signedIn: locals.canEdit, setting: getDisplayZone(db), cookie: cookies.get('tz') ?? null }),
    dateFormat: locals.canEdit ? getDateFormat(db) : DEFAULT_DATE_FORMAT, recapsTab: hasRecaps(db, localToday(), locals.canSeePrivate), hideStatsCosts: hiddenCosts(db).stats,
    // ponytail: O(ticked brews) per account page (espresso shots usually tick a basket); cache with #208 if it shows in timings
    statsPours: accountBrewerFacts(db).some((b) => pourType(b.brewerType)) };
};
