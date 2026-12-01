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
import { version } from '../../package.json';

export const load: LayoutServerLoad = ({ locals, url, cookies }) => {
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
  const lastDeployed = getLastDeployed(db);
  const lastUpdated = [row.dataUpdated, lastDeployed].filter((v): v is string => v != null).sort().at(-1) ?? null;
  ensureRecapAlerts(db, localToday(), locals.isAdmin);
  const alerts = locals.isAdmin ? getActiveAlerts(db) : [];
  // Coffee names in a keyword color, for CoffeeName's `text` mode (names inside headlines, labels and tips).
  // ponytail: scans every name per request (a few hundred rows); filter in SQL if that ever shows up in timings.
  const names = db.prepare('SELECT coffee_name AS n FROM coffees UNION SELECT name FROM beanconqueror_beans').all() as { n: string }[];
  const coloredNames = names.map((r) => r.n).filter((n) => nameColor(n));
  const recapReady = recapReadyYear(db, localToday(), locals.isAdmin);
  return { lastUpdated, lastDeployed, isAdmin: locals.isAdmin, signedIn: !!locals.account, version, alerts, coloredNames, site: siteFor(url.host),
    recapReady, brewingZone: brewingZone(),
    displayZone: resolveDisplayZone({ signedIn: locals.isAdmin, setting: getDisplayZone(db), cookie: cookies.get('tz') ?? null }), dateFormat: locals.isAdmin ? getDateFormat(db) : DEFAULT_DATE_FORMAT, recapTone: recapReady ? coverTone(recapReady) : null,
    // The sidebar's remembered collapse (cookie, so the first render has the right width); null = CSS decides by width.
    nav: ((v): 'collapsed' | 'expanded' | null => (v === 'collapsed' || v === 'expanded' ? v : null))(cookies.get('nav')),
    recapsTab: hasRecaps(db, localToday(), locals.isAdmin),
    helpNav: helpGroups(guides) }; // the Help panel's page list
};
