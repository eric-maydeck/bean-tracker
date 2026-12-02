import type { PageServerLoad } from './$types';
import { requireAccountPage } from '#lib/server/accountPage.ts';
import { getDb, getBrewingZone, getDateFormat, getHouseholdSize, lastImportedAt } from '#lib/server/db.ts';
import { getAccount } from '#lib/server/accounts.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { SECTIONS } from '#lib/server/visibility.ts';
import { hiddenCosts } from '#lib/server/costHiding.ts';
import { listSessions } from '#lib/server/sessions.ts';
import { getBrewDoses, getBrewRatios } from '#lib/server/brewNow/prefs.ts';
import { listRecipes } from '#lib/server/recipes.ts';
import { countUnmatchedBeanConquerorBeans } from '#lib/server/beanconqueror.ts';
import { localToday } from '#lib/server/localToday.ts';
import { localStamp, formatDay } from '#lib/localDate.ts';
import { ACCOUNT_PAGES } from '#lib/nav.ts';

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// One tile per subpage: its state as caption items, and an accent flag only for what needs attention or is unusual.
export const load: PageServerLoad = ({ locals, url, params }) => {
  params.username; // rerun when the account in the url changes
  const account = requireAccountPage(locals, url);
  const db = getDb();
  const a = getAccount(getSharedDb(), account.id)!;
  const fmt = getDateFormat(db);
  const zone = getBrewingZone(db);
  const hidden = hiddenCosts(db);
  const devices = listSessions(getSharedDb(), a.id).length;
  const unmatched = countUnmatchedBeanConquerorBeans(db);
  const last = lastImportedAt(db);
  const shown = a.publicSections.split(',').filter(Boolean).length;

  const tile: Record<string, { caption: string[]; flag: string | null }> = {
    profile: { caption: a.displayName && a.displayName !== a.username ? [a.displayName, a.username] : [a.username], flag: null },
    privacy: {
      caption: a.visibility === 'public' ? ['Public', `${shown} of ${SECTIONS.length} sections`] : ['Private'],
      flag: hidden.backlog && hidden.stats ? 'Costs hidden' : hidden.backlog ? 'Costs hidden in backlog' : hidden.stats ? 'Costs hidden in stats' : null
    },
    security: {
      caption: [a.discordId && 'Discord', a.passwordHash && 'Password', a.totpSecret && 'Authenticator on'].filter((x): x is string => !!x),
      flag: devices > 1 ? `${devices} devices signed in` : null
    },
    time: { caption: [zone, formatDay(localToday(), fmt)], flag: null },
    brewing: {
      caption: [`Household of ${getHouseholdSize(db)}`, count(getBrewDoses(db).length, 'dose'), count(getBrewRatios(db).ratios.length, 'ratio'), count(listRecipes(db).length, 'recipe')],
      flag: null
    },
    'bean-conqueror': {
      caption: [last ? `Last upload ${formatDay(localStamp(last, zone).slice(0, 10), fmt)}` : 'No upload yet'],
      flag: unmatched > 0 ? `${count(unmatched, 'bean')} to match` : null
    }
  };
  return { tiles: ACCOUNT_PAGES.map((p) => ({ slug: p.slug, ...tile[p.slug] })) };
};
