import { redirect } from '@sveltejs/kit';
import { at } from '#lib/paths.ts';
import type { PageServerLoad } from './$types';
import { getDb } from '#lib/server/db.ts';
import { localTodayDate } from '#lib/server/localToday.ts';
import { getOpenCoffees, getBacklogCoffees } from '#lib/server/coffees.ts';
import { setupIncomplete } from '#lib/server/setup.ts';
import { hiddenCosts, withoutCoffeeCosts } from '#lib/server/costHiding.ts';
import type { CoffeeWithComputed } from '#lib/server/urgency.ts';
import { pickRedirect } from './onDeckUrl';
import { buildOnDeckData } from './onDeckData';

export const load: PageServerLoad = ({ url, params, locals }) => {
  params.username; // rerun when the account in the url changes
  const to = pickRedirect(url.searchParams);
  if (to) redirect(307, at(`/users/${params.username}`, to)); // old /on-deck?view=pick links
  const db = getDb();
  const noCoffees = (db.prepare(`SELECT COUNT(*) AS n FROM coffees`).get() as { n: number }).n === 0;
  const strip = hiddenCosts(db).backlog ? (c: CoffeeWithComputed) => withoutCoffeeCosts(c, locals.canEdit) : undefined;
  return { ...buildOnDeckData(getOpenCoffees(db), getBacklogCoffees(db), localTodayDate(), strip), firstRun: !!locals.canEdit && noCoffees, wizard: setupIncomplete(db) };
};
