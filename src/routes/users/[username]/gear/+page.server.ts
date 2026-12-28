import type { PageServerLoad } from './$types';
import { getDb } from '#lib/server/db.ts';
import { loadFacts, brewerWords } from '#lib/server/insights/facts.ts';
import { localToday } from '#lib/server/insights/time.ts';
import { dialInIds, onceDialed } from '#lib/server/insights/dialed.ts';
import { getGearDetails } from '#lib/server/gearDetails.ts';
import { hiddenCosts, withoutGearCosts } from '#lib/server/costHiding.ts';
import { burrSetNames } from '#lib/server/burrs.ts';
import { labOptions } from '#lib/server/insights/lab.ts';
import { brewGroup } from '#lib/insightsUrl.ts';
import { trophyCase, gearArchive, statsLinks } from '#lib/server/insights/trophies.ts';

// Public, like /stats. Every piece of gear, all time, with Stats' defaults ("current" ratings, "once dialed" scoring),
// so a card matches Stats' All time view.
export const load: PageServerLoad = ({ params, locals }) => {
  params.username; // rerun when the account in the url changes
  const db = getDb();
  const hideCosts = hiddenCosts(db).stats; // gear cost follows "Hide costs in stats"
  const { brews: everyBrew, bags } = loadFacts(db, hideCosts);
  const archive = gearArchive(db);
  const trophies = trophyCase(everyBrew, archive, localToday(), { ratings: 'current', scored: onceDialed(everyBrew, dialInIds(everyBrew)), unused: burrSetNames(db) }, withoutGearCosts(getGearDetails(db), hideCosts, !!locals?.canEdit));
  // Every burr set has a card here, so the form's list comes from the cards (costs already hidden).
  const burrSets = trophies.filter((t) => t.kind === 'burrs').map(({ name, key, values }) => ({ name, key, values }));
  const grinderBurrs = Object.fromEntries(archive.grinderBurrs!);
  // Brews with two or more filters ticked: one is probably an accessory, so the page links to the first of their ticked filters that has a card (no link when none does).
  // Shots and soups are left out: two puck papers (top and bottom) are filters on purpose.
  const two = everyBrew.filter((b) => (b.filters?.length ?? 0) >= 2 && brewGroup(b.brewerType) === 'filter');
  const first = two.flatMap((b) => b.filters ?? []).map((n) => trophies.find((t) => t.kind === 'filter' && t.name === n)).find(Boolean);
  const doubleFilter = two.length ? { brews: two.length, firstKey: first?.key ?? null } : null;
  return { brewer: brewerWords(everyBrew), hideCosts, trophies, grinderBurrs, burrSets, doubleFilter, statsLinks: statsLinks(trophies, labOptions(everyBrew, bags)) };
};
