import type { LayoutServerLoad } from './$types';
import { getDb, getLastDeployed, getDisplayZone, getDateFormat } from '#lib/server/db.ts';
import { getActiveAlerts } from '#lib/server/alerts.ts';
import { nameColor } from '#lib/nameColor.ts';
import { siteFor } from '#lib/server/siteConfig.ts';
import { DEFAULT_DATE_FORMAT, brewingZone } from '#lib/localDate.ts';
import { resolveDisplayZone } from '#lib/displayZone.ts';
import { localToday } from '#lib/server/localToday.ts';
import { ensureRecapAlerts, recapReadyYear } from '#lib/server/recaps/store.ts';
import { coverTone } from '#lib/server/recaps/select.ts';
import { hasRecaps } from '#lib/server/recaps/recap.ts';
import { helpGroups } from '#lib/help.ts';
import { guides } from '#lib/server/guides.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { ownerUsername } from '#lib/server/accounts.ts';
import { version } from '../../package.json';

function homeFor(locals: App.Locals): string {
  try {
    return `/users/${locals.target?.username ?? locals.account?.username ?? ownerUsername(getSharedDb())}`;
  } catch {
    return '/'; // no owner account yet (first-run setup)
  }
}

export const load: LayoutServerLoad = ({ locals, url, cookies }) => {
  const lastDeployed = getLastDeployed();
  const base = {
    canEdit: locals.canEdit, canSeePrivate: locals.canSeePrivate, signedIn: !!locals.account, version, site: siteFor(url.host), brewingZone: brewingZone(), lastDeployed,
    // The sidebar's remembered collapse (cookie, so the first render has the right width); null = CSS decides by width.
    nav: ((v): 'collapsed' | 'expanded' | null => (v === 'collapsed' || v === 'expanded' ? v : null))(cookies.get('nav')),
    helpNav: helpGroups(guides), // the Help panel's page list
    // Where "home" goes: the page's account, else the signed-in account's, else the owner's.
    home: homeFor(locals)
  };
  // Pages off /users/<name> have no account: nothing to read, safe defaults.
  if (!locals.target)
    return { ...base, lastUpdated: lastDeployed, alerts: [], coloredNames: [] as string[], recapReady: null, recapTone: null, recapsTab: false,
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
    dateFormat: locals.canEdit ? getDateFormat(db) : DEFAULT_DATE_FORMAT, recapsTab: hasRecaps(db, localToday(), locals.canSeePrivate) };
};
