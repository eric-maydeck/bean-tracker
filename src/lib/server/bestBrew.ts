import type { DatabaseSync } from 'node:sqlite';
import { loadFacts, type BrewFact } from './insights/facts.ts';
import { brewTip, recentExtra, type Tip } from './insights/recentTips.ts';

// The coffee page's "Best brew" (Favorites tile): this coffee's highest-rated brew (ties: the latest), with the same tip the
// Stats overview's Recent panel shows for a brew (recentTips.ts brewTip).
export type BestBrew = { rating: number; date: string; grinder: string | null; setting: string | null; dripper: string | null; tip: Tip };

export const pickBest = (brews: readonly BrewFact[]): BrewFact | null =>
  brews.reduce<BrewFact | null>((m, b) => (b.rating! > 0 && (!m || b.rating! > m.rating! || (b.rating === m.rating && b.localTime > m.localTime)) ? b : m), null);

export function bestBrew(db: DatabaseSync, coffeeId: number, name: string, noCost: boolean, day: (iso: string) => string, show: { gear: boolean; notes: boolean; recipe: boolean }): BestBrew | null {
  const { brews, bags } = loadFacts(db, noCost, coffeeId);
  const top = pickBest(brews.filter((b) => b.coffeeId === coffeeId));
  if (!top) return null;
  const best = show.gear ? top : { ...top, grinder: null, grind: null, rpm: null, dripper: null, filter: null }; // the tip then has no Gear group
  // The free text (brew notes, recipe name) belongs to the stats and recipes sections: leave it out for a viewer who can't open those.
  const x = recentExtra(db, [best.id], [coffeeId]).brews.get(best.id);
  const extra = x && { notes: show.notes ? x.notes : undefined, recipe: show.recipe ? x.recipe : undefined };
  return {
    rating: best.rating!, date: best.localDate, grinder: best.grinder, setting: best.grind, dripper: best.dripper,
    tip: brewTip(best, name, bags.find((g) => g.id === coffeeId), { all: brews, day }, extra)
  };
}
