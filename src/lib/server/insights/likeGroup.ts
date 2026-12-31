import type { DatabaseSync } from 'node:sqlite';
import { DEFAULTS, type LikeView } from '#lib/insightsUrl.ts';
import { POOLED_MIN_BAGS, POOLED_MIN_BREWS, pooled, single, type Sample } from '#lib/sample.ts';
import { loadFacts, type BagFact, type BrewFact } from './facts';
import { dialInIds, onceDialed } from './dialed';
import { bagSizes, countsForRating } from './ratings';
import { roastKey } from './facts';
import { groupsFor, type LabFilters } from './lab';
import { groupBy } from './records';
import { bagWeight, mean, wmean } from './stats';

export interface Like {
  label: string; // the group, as Sweet spots names it, led by "decaf" for a decaf bag ("Washed Light coffees from Kenya")
  score: number; // the bag's mean rating over `rows`
  groupMean: number; // the group's other bags, each bag's mean weighted bagWeight (n/(n+2))
  gap: number; // score − groupMean
  rank: number; of: number; // the bag's place among the group's bags and itself, best first; ties share a place
  sample: Sample; // the bag's own (one-bag rule)
}

// A bag's ladder fields; no roast level → no ladder (the widest step is roast level). An unknown process is no key.
const filtersOf = (b: BrewFact): LabFilters | null =>
  b.roastLevel ? {
    roast: roastKey(b)!, process: b.processGroup === 'Other / Unknown' ? undefined : b.processGroup,
    origin: b.origin ?? undefined, roaster: b.roaster ?? undefined
  } : null;

// Each bag's like-group: the narrowest groupsFor step (roast + process + origin +
// roaster → roast + process + roaster → roast + process → roast) whose bags, without the bag itself, pass the
// pooled small-sample rule. Every bag of the group counts, weighted by its brews (bagWeight: a 1-brew bag a third, user
// ruling 2026-10-17); the bag itself may be small (its own sample says so). `rows`: rated, linked brews already cut to the
// view (Coffees filter, Period, Current/All, Once dialed). No qualifying step: no entry.
// `sizes` (bagSizes): each bag's size, dial-in brews included, for its own sample and the group step's 10-brew rule
// (coordinator ruling 2026-10-17, following item A); absent = its rows.
// The ladder runs on one brew per bag (its first: every ladder field is the coffee's, so a bag's brews share them);
// every step has the bag's roast level, so bags are pre-split by it.
// `outside`: for roaster-level comparisons. The group leaves out every bag of the bag's own roaster and the
// ladder skips its roaster step, so a roaster is never compared against itself.
// A bag's group holds only its own kind (decaf with decaf, caffeinated with caffeinated; user 2026-11-05), so every
// caller (Leaderboards, Lab, Records, findings, coffee page) gets the rule here; a mixed roaster compares bag by bag.
// `twins` (twinKeys): a repurchase of the same coffee is left out of its twin's group, so a coffee is never compared
// with itself (stats audit 2026-10-17: 9 twin pairs sat in each other's groups).
export function likeGaps(
  rows: readonly BrewFact[], outside = false, twins?: ReadonlyMap<number, string>, sizes?: ReadonlyMap<number, number>
): Map<number, Like> {
  const byBag = groupBy(rows, (b) => b.coffeeId);
  const score = new Map([...byBag].map(([id, bs]) => [id, mean(bs.map((b) => b.rating!))]));
  const weight = new Map([...byBag].map(([id, bs]) => [id, bagWeight(bs.length)]));
  const byRoast = groupBy([...byBag.values()].map((bs) => bs[0]), roastKey);
  const out = new Map<number, Like>();
  for (const [id, bs] of byBag) {
    const f = filtersOf(bs[0]);
    if (!f) continue;
    const r = bs[0].roaster;
    if (outside) delete f.roaster;
    const twin = twins?.get(id!);
    const g = groupsFor((byRoast.get(f.roast!) ?? []).filter((b) => b.decaf === bs[0].decaf && b.coffeeId !== id && !(twin && twins!.get(b.coffeeId!) === twin) && !(outside && r && b.roaster === r)), f)
      // pooled() calls an empty group "no data", not small, so an empty step must be rejected here.
      .find((x) => {
        const brews = x.brews.reduce((n, b) => n + (sizes ? sizes.get(b.coffeeId!) ?? 0 : byBag.get(b.coffeeId!)!.length), 0);
        return x.brews.length > 0 && !pooled(x.brews.length, brews).small;
      });
    if (!g) continue;
    const ids = g.brews.map((b) => b.coffeeId!);
    const mine = score.get(id)!, groupMean = wmean(ids.map((x) => score.get(x)!), ids.map((x) => weight.get(x)!));
    out.set(id, {
      label: (bs[0].decaf ? 'decaf ' : '') + g.name, score: mine, groupMean, gap: mine - groupMean,
      rank: 1 + ids.filter((x) => score.get(x)! > mine).length, of: ids.length + 1, sample: single(sizes?.get(id!) ?? bs.length, bs.length)
    });
  }
  return out;
}

// Each bag's coffee (roaster + name, case-insensitive, as repeatBuys keys repurchases), for likeGaps' `twins`.
export const twinKeys = (bags: readonly BagFact[]): Map<number, string> =>
  new Map(bags.map((b) => [b.id, `${b.roaster.toLowerCase()}|${b.name.toLowerCase()}`]));

// A coffee counts once by roaster + name (twinKeys: a rebought bag is the same coffee), linked or a BQ bean with no coffee.
// Overview's Unique coffees and the Milestones coffee counts share it.
export const coffeeKeys = (bags: readonly BagFact[]) => {
  const twins = twinKeys(bags);
  return (b: BrewFact): string | null =>
    b.coffeeId !== null ? twins.get(b.coffeeId) ?? `c${b.coffeeId}` : b.bqBean ? `${(b.bqBean.roaster ?? '').toLowerCase()}|${b.bqBean.name.toLowerCase()}` : null;
};

export interface RoasterLike { gap: number; gaps: number[]; ws: number[]; bags: number; brews: number; scored: number } // brews: before the skip
// Each roaster's mean gap against like coffees from other roasters (likeGaps `outside`), every bag's gap weighted
// bagWeight (a 1-brew bag counts a third; user ruling 2026-10-17). The one computation behind the Leaderboards
// roaster row and the likeRoaster finding. `ws`: the gaps' weights, for the finding's test.
// `sizes` (bagSizes): `brews` counts each bag's rated brews before the dial-in skip, for the 10-brew rule (and so do
// the like groups); the weights stay on the brews scored.
export function roasterLikes(rows: readonly BrewFact[], twins?: ReadonlyMap<number, string>, sizes?: ReadonlyMap<number, number>): Map<string, RoasterLike> {
  const roasterOf = new Map(rows.map((b) => [b.coffeeId, b.roaster]));
  const out = new Map<string, RoasterLike>();
  const scored = groupBy(rows, (b) => b.coffeeId);
  for (const [r, g] of groupBy([...likeGaps(rows, true, twins, sizes)].filter(([id]) => roasterOf.get(id)), ([id]) => roasterOf.get(id)!)) {
    const gaps = g.map(([, l]) => l.gap), ws = g.map(([id]) => bagWeight(scored.get(id)!.length));
    out.set(r, { gap: wmean(gaps, ws), gaps, ws, bags: g.length, brews: g.reduce((n, [, l]) => n + l.sample.brews, 0), scored: g.reduce((n, [id]) => n + scored.get(id)!.length, 0) });
  }
  return out;
}

// The /coffees/[slug] panel's rows (spec Part 4, gate P4): all time, rated linked brews under the view's Ratings,
// and Brews (default: Calibrated, Once dialed). Always only the coffee's own kind: a decaf compares with decafs,
// a caffeinated one with caffeinated (user, 2026-11-05: a massive difference in how it is brewed), whatever the Caffeine filter.
function viewPool(brews: readonly BrewFact[], dialIn: ReadonlySet<number>, v: LikeView, decaf: boolean): readonly BrewFact[] {
  const pool = brews.filter((b) => b.decaf === decaf);
  return v.dial === 'all' ? pool : onceDialed(pool, dialIn);
}
const viewRows = (brews: readonly BrewFact[], dialIn: ReadonlySet<number>, v: LikeView, decaf: boolean): BrewFact[] =>
  viewPool(brews, dialIn, v, decaf).filter((b) => b.coffeeId !== null && countsForRating(b, v.ratings ?? DEFAULTS.ratings) && b.rating! > 0);

// No panel, and why (gate P4): one line, its counts for the tip, and the nearest view that has a comparison (null: none).
export interface NoLike { why: string; rows: [string, string][]; fix: LikeView | null }

// The panel for a coffee under a view, or why there is none; null when the coffee has no rated brews at all.
// ponytail: loads every brew per coffee-page view, up to 5 likeGaps runs when there is no panel; cache if it ever shows.
export function coffeeLike(db: DatabaseSync, id: number, v: LikeView = {}, noCost = false): { like: Like } | NoLike | null {
  const { brews, bags } = loadFacts(db, noCost);
  const dialIn = dialInIds(brews), twins = twinKeys(bags);
  const decaf = bags.find((b) => b.id === id)?.decaf ?? false;
  const like = likeGaps(viewRows(brews, dialIn, v, decaf), false, twins, bagSizes(viewPool(brews, dialIn, v, decaf), v.ratings ?? DEFAULTS.ratings)).get(id);
  if (like) return { like };
  const mine = brews.filter((b) => b.coffeeId === id && b.rating !== null && b.rating > 0);
  if (!mine.length) return null;
  const n = mine.length, ratings = v.ratings ?? DEFAULTS.ratings;
  const early = mine.filter((b) => !countsForRating(b, ratings)).length;
  // Dial-in brews among the calibrated ones only, so the tip's rows don't overlap: early + dialing + left = n.
  const dialing = v.dial === 'all' ? 0 : mine.filter((b) => countsForRating(b, ratings) && dialIn.has(b.id)).length;
  const left = mine.filter((b) => countsForRating(b, ratings) && (v.dial === 'all' || !dialIn.has(b.id))).length;
  const all = n === 1 ? 'its only rated brew is' : `all ${n} rated brews are`;
  const why = !mine[0].roastLevel ? 'No comparison: this coffee has no roast level.'
    : !left ? `No comparison yet: ${all} ${early === n ? 'from before calibration' : !early ? 'dial-in brews' : 'from before calibration or dial-in'}.`
    : `No comparison yet: too few similar ${decaf ? 'decaf' : 'caffeinated'} coffees to compare with.`;
  // The widest like group (same roast level), as likeGaps sees it under this view.
  const similar = viewRows(brews, dialIn, v, decaf).filter((b) => b.coffeeId !== id && b.roastLevel === mine[0].roastLevel);
  const rows: [string, string][] = [
    ['Rated brews', `${n}`],
    ...(ratings === 'current' ? [['Before calibration', `${early}`] as [string, string]] : []),
    ...(v.dial !== 'all' ? [['Dial-in brews', `${dialing}`] as [string, string]] : []),
    ...(left && mine[0].roastLevel ? [
      [`Other ${decaf ? 'decaf ' : ''}${mine[0].roastLevel} coffees`, `${new Set(similar.map((b) => b.coffeeId)).size} bags, ${similar.length} brews`],
      ['Needed', `${POOLED_MIN_BAGS}+ bags, ${POOLED_MIN_BREWS}+ brews`]
    ] as [string, string][] : [])
  ];
  // The nearest view with a comparison: Ratings, Brews, both.
  const fix = ([{ ...v, ratings: 'all' }, { ...v, dial: 'all' }, { ...v, ratings: 'all', dial: 'all' }] as LikeView[])
    .find((x) => JSON.stringify(x) !== JSON.stringify(v) && likeGaps(viewRows(brews, dialIn, x, decaf), false, twins, bagSizes(viewPool(brews, dialIn, x, decaf), x.ratings ?? DEFAULTS.ratings)).has(id));
  return { why, rows, fix: fix ?? null };
}
