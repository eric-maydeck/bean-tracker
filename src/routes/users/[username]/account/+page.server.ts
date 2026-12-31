import { redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { requireOwner } from '#lib/server/auth.ts';
import { requireAccountPage } from '#lib/server/accountPage.ts';
import { getDb, getBrewingZone, getDateFormat, getHouseholdSize, lastImportedAt } from '#lib/server/db.ts';
import { getAccount, accountCreatedAt } from '#lib/server/accounts.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { SECTIONS } from '#lib/server/visibility.ts';
import { hiddenCosts } from '#lib/server/costHiding.ts';
import { listSessions } from '#lib/server/sessions.ts';
import { getBrewDoses, getBrewRatios } from '#lib/server/brewNow/prefs.ts';
import { listRecipes } from '#lib/server/recipes.ts';
import { getRatingSettings, ratingScales } from '#lib/server/coffeeRating.ts';
import { countUnmatchedBeanConquerorBeans } from '#lib/server/beanconqueror.ts';
import { localToday } from '#lib/server/localToday.ts';
import { localStamp, formatDay } from '#lib/localDate.ts';
import { ACCOUNT_PAGES } from '#lib/nav.ts';
import { dismissSetup } from '#lib/server/setup.ts';

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// One tile per subpage: a short descriptor under the title, and a stat line at the bottom that elaborates on it
// (the Sign-in and security pattern: "Password" … "2 devices signed in").
export const load: PageServerLoad = ({ locals, url, params }) => {
  params.username; // rerun when the account in the url changes
  const account = requireAccountPage(locals, url);
  const db = getDb();
  const a = getAccount(getSharedDb(), account.id)!;
  const fmt = getDateFormat(db);
  const zone = getBrewingZone(db);
  const hidden = hiddenCosts(db);
  const rating = getRatingSettings(db);
  const { site } = ratingScales(db, rating);
  const devices = listSessions(getSharedDb(), a.id).length;
  const unmatched = countUnmatchedBeanConquerorBeans(db);
  const last = lastImportedAt(db);
  const created = accountCreatedAt(getSharedDb(), a.id);
  const shown = a.publicSections.split(',').filter(Boolean).length;

  const costs = hidden.backlog && hidden.stats ? 'Costs hidden' : hidden.backlog ? 'Costs hidden in backlog' : hidden.stats ? 'Costs hidden in stats' : null;
  const tile: Record<string, { caption: string[]; stat: string[] }> = {
    profile: {
      caption: [a.displayName && a.displayName !== a.username ? a.displayName : a.username],
      stat: [`Member since ${formatDay(localStamp(new Date(created).toISOString(), zone).slice(0, 10), fmt)}`]
    },
    privacy: {
      caption: [a.visibility === 'public' ? 'Public' : 'Private', ...(costs ? [costs] : [])],
      stat: [a.visibility === 'public' ? `${shown} of ${SECTIONS.length} sections visible` : 'Only you can see it']
    },
    security: {
      caption: [a.discordId && 'Discord', a.passwordHash && 'Password', a.totpSecret && 'Authenticator on'].filter((x): x is string => !!x),
      stat: [`${count(devices, 'device')} signed in`]
    },
    time: { caption: [zone], stat: [`Dates show as ${formatDay(localToday(), fmt)}`] },
    brewing: {
      caption: [`Household of ${getHouseholdSize(db)}`],
      stat: [count(getBrewDoses(db).length, 'dose'), count(getBrewRatios(db).ratios.length, 'ratio'), count(listRecipes(db).length, 'recipe')]
    },
    ratings: {
      caption: [rating.siteOn ? `On, ${site.min}-${site.max} in steps of ${site.step}` : 'Off'],
      stat: [(rating.showOnPages ?? rating.siteOn) ? 'Shown on coffee pages' : 'Not on coffee pages']
    },
    'bean-conqueror': {
      caption: [last ? `Last upload ${formatDay(localStamp(last, zone).slice(0, 10), fmt)}` : 'No upload yet'],
      stat: unmatched > 0 ? [`${count(unmatched, 'bean')} to match`] : last ? ['All beans matched'] : []
    },
    data: { caption: ['Download a copy of everything'], stat: ['Or delete your account'] }
  };
  return { tiles: ACCOUNT_PAGES.map((p) => ({ slug: p.slug, ...tile[p.slug] })) };
};

export const actions: Actions = {
  // Posted from any account page; without JS, go back to the page it came from (an account page of this account only).
  dismissSetup: ({ locals, request, params }) => {
    requireOwner(locals);
    dismissSetup(getDb());
    const back = new URL(request.headers.get('referer') ?? 'http://x/').pathname;
    const home = `/users/${params.username}/account`;
    if (back === home || back.startsWith(`${home}/`)) redirect(303, back);
    redirect(303, home);
  }
};
