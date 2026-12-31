import { createHash } from 'node:crypto';
import { isEspressoTool } from '#lib/gear.ts';
import type { DatabaseSync } from 'node:sqlite';
import { getHouseholdSize } from '#lib/server/db.ts';
import { getGearDetails } from '#lib/server/gearDetails.ts';
import { hiddenCosts, withoutGearCosts } from '#lib/server/costHiding.ts';
import type { Recipe } from '#lib/recipes.ts';
import { dialInIds, onceDialed } from '#lib/server/insights/dialed.ts';
import { loadFacts, loadFactsNoGear, type BagFact, type BrewFact } from '#lib/server/insights/facts.ts';
import type { GenCtx } from '#lib/server/insights/insightGenerators.ts';
import { gramsOnHand, loggedGrams } from '#lib/server/insights/overview.ts';
import { loadPourFacts, type PourFact } from '#lib/server/insights/pours.ts';
import { inPeriod, type Period } from '#lib/server/insights/time.ts';
import { gearArchive, trophyCase, type Trophy } from '#lib/server/insights/trophies.ts';
import { BQ_SCALES_KEY } from '#lib/server/bqScales.ts';

export interface YearCtx {
  year: number; period: Period; today: string; preview: boolean;
  everyBrew: readonly BrewFact[]; bags: readonly BagFact[];
  brews: readonly BrewFact[]; // localDate in the year, every brew, decaf included, ratings as stored
  scored: readonly BrewFact[]; // onceDialed(brews, dialInIds(everyBrew)); use with countsForRating(b, 'current')
  prevBrews: readonly BrewFact[]; // the calendar year before
  pours: { facts: ReadonlyMap<number, PourFact>; recipes: Recipe[] };
  trophies: Trophy[];
  gearHidden: boolean; // the viewer may not see gear (#326): everyBrew has none and there are no trophies
  drippers: readonly (string | null)[]; // one per brew in the year, always with gear: only traits.ts reads it, and words it vaguely
  size: number; // getHouseholdSize(db)
  db: DatabaseSync;
}

// null = no brews in the year. A preview (the open year, admin only) ends today.
export function loadYear(db: DatabaseSync, year: number, today: string, preview: boolean, hideGear = false): YearCtx | null {
  const noCost = hiddenCosts(db).stats; // "Hide costs in stats" covers Recaps: no cost line, no gear cost
  const withGear = loadFacts(db, noCost);
  const { brews: everyBrew, bags } = hideGear ? loadFactsNoGear(db, noCost) : withGear;
  const period: Period = { start: `${year}-01-01`, end: preview ? today : `${year}-12-31` };
  const brews = everyBrew.filter((b) => inPeriod(b.localDate, period));
  if (!brews.length) return null;
  const scored = onceDialed(brews, dialInIds(everyBrew));
  return {
    year, period, today, preview, everyBrew, bags, brews, scored,
    prevBrews: everyBrew.filter((b) => b.localDate.startsWith(`${year - 1}-`)),
    gearHidden: hideGear, drippers: withGear.brews.filter((b) => inPeriod(b.localDate, period)).map((b) => b.dripper),
    pours: loadPourFacts(db, withGear.brews), // the dripper decides whether pour speed counts, as for the owner
    // Accessories, burr sets and espresso tools stay out of the recap, like the Stats gear panel (#188 handles recaps).
    trophies: hideGear ? [] : trophyCase(everyBrew, gearArchive(db), today, { period, ratings: 'current', scored }, withoutGearCosts(getGearDetails(db), noCost)).filter((t) => t.kind !== 'accessory' && t.kind !== 'burrs' && !isEspressoTool(t.kind)),
    size: getHouseholdSize(db), db
  };
}

// Mirrors /stats' insightsTab context (no filters): brews = scored, allBrews = every rating, wholeBrews = y.brews (in-period, every rating, before once-dialed; no brew filters here).
// Dial-in generators want {...ctx, brews: ctx.allBrews} (as insightsTab does).
export function toGenCtx(y: YearCtx): GenCtx {
  return {
    brews: y.scored, allBrews: y.brews, wholeBrews: y.brews, brewFilters: {},
    dialIn: dialInIds(y.everyBrew), bags: y.bags, prevBrews: onceDialed(y.prevBrews, dialInIds(y.everyBrew)), ratings: 'current', today: y.today,
    householdSize: y.size, onHandG: gramsOnHand(y.bags, y.everyBrew), logged: loggedGrams(y.everyBrew),
    period: { from: y.period.start!, to: y.period.end }, dataStart: y.everyBrew[0].localDate,
    pours: undefined
  };
}

// Part 3's cache key: changes on a brew import, a coffee/gear/recipe/pour edit or a household size change.
export function dataStamp(db: DatabaseSync): string {
  const one = (sql: string) => JSON.stringify(db.prepare(sql).get());
  // A BQ scale change rewrites ratings without touching imported_at. Absent when nothing is saved: the stamp is as before.
  const scales = db.prepare(`SELECT value FROM app_meta WHERE key = ?`).get(BQ_SCALES_KEY) as { value: string } | undefined;
  const parts = [
    one(`SELECT COUNT(*) n, MAX(imported_at) m FROM beanconqueror_brews`),
    one(`SELECT MAX(updated_at) m FROM coffees`),
    one(`SELECT MAX(updated_at) m FROM gear_details`),
    one(`SELECT MAX(updated_at) m FROM recipes`),
    one(`SELECT COUNT(*) n, MAX(read_at) m FROM brew_pour_readings`),
    getHouseholdSize(db),
    hiddenCosts(db).stats, // a cost card is never served once costs are hidden, nor a bare one after they return
    ...(scales ? [scales.value] : [])
  ];
  return createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 10);
}
