import { enoughRated } from '#lib/sample.ts';
import type { Ratings } from '#lib/insightsUrl.ts';
import { byGroup, type BrewFact, type BagFact } from './facts';
import { inPeriod, trackedDays, addDays, daysBetween, type Period } from './time';
import { countsForRating } from './ratings';
import { twinKeys } from './likeGroup';
import { brewTip, bagTip, type RecentCtx, type Tip } from './recentTips';

export interface OverviewTiles {
  brews: number;
  coffees: number; // distinct coffees brewed (a rebought bag is the same coffee)
  roasters: number; // distinct roasters brewed
  newRoasters: number; // roasters whose first brew ever is in the period
  grams: number;
  spend: number;
  avgRating: number | null;
  rated: number;
  bagsAdded: number; // by roast date, like spend
  gramsAdded: number;
  bagsFinished: number;
  costPerBrew: number | null;
  brewsPerDay: number | null;
  avgDose: number | null; // g
  avgRestDays: number | null;
  avgBrewTime: number | null; // seconds
  avgBagSize: number | null; // g, bags bought in the period
  avgTempC: number | null;
}

// A total sums over the period; an average doesn't grow with its length. Coffees and roasters are distinct counts: they don't
// scale with days either (8 over 60 days is not 4 over 30), so they compare raw like an average.
export const TILE_KIND: Record<keyof OverviewTiles, 'total' | 'average'> = {
  brews: 'total',
  coffees: 'average',
  roasters: 'average',
  newRoasters: 'total',
  grams: 'total',
  spend: 'total',
  bagsAdded: 'total',
  gramsAdded: 'total',
  bagsFinished: 'total',
  rated: 'total',
  avgRating: 'average',
  costPerBrew: 'average',
  brewsPerDay: 'average',
  avgDose: 'average',
  avgRestDays: 'average',
  avgBrewTime: 'average',
  avgBagSize: 'average',
  avgTempC: 'average'
};

const WHOLE: readonly (keyof OverviewTiles)[] = ['coffees', 'roasters', 'newRoasters'];
// Per person: totals (not WHOLE: counts of which, not amounts) and brews per day ÷ household size,
// an even split (Bean Conqueror
// doesn't record who brewed). Averages don't change. Applied before compareTiles, so
// deltas, % and "vs N at that pace" read per person too.
export function perPerson(t: OverviewTiles, size: number): OverviewTiles {
  if (size === 1) return t;
  const out: Record<string, number | null> = { ...t };
  for (const k of Object.keys(t) as (keyof OverviewTiles)[]) {
    if (!WHOLE.includes(k) && (TILE_KIND[k] === 'total' || k === 'brewsPerDay') && t[k] !== null) out[k] = t[k]! / size;
  }
  return out as unknown as OverviewTiles;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const present = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null);

// Each roaster's first brew date. Built from every brew, so a filter can't make an old roaster look new.
export function roasterFirsts(brews: readonly BrewFact[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const b of brews) if (b.roaster && (m.get(b.roaster) ?? '9') > b.localDate) m.set(b.roaster, b.localDate);
  return m;
}

// Spend, bags added and grams added = bags bought (roast date) in the period; subscription deliveries are
// already logged as bags. Bags finished = archived bags whose last brew is in it.
// Brews per day divides by the period's tracked days (trackedDays: from the first
// brew ever, `dataStart`, up to `today`), so neither the time before tracking nor a
// calendar year's future dilutes it.
export function overviewTiles(
  brews: readonly BrewFact[], bags: readonly BagFact[], p: Period, ratings: Ratings, today = p.end,
  dataStart: string | null = p.start, // default: tracked from the period's start
  firsts: ReadonlyMap<string, string> = roasterFirsts(brews)
): OverviewTiles {
  const inP = brews.filter((b) => inPeriod(b.localDate, p));
  const rated = inP.filter((b) => countsForRating(b, ratings)).map((b) => b.rating!);
  const days = trackedDays(p, dataStart, today);
  const added = bags.filter((g) => g.purchaseDate && inPeriod(g.purchaseDate, p));
  const twins = twinKeys(bags);
  // An unlinked BQ bean is a coffee too, by the same roaster + name.
  const coffeeOf = (b: BrewFact) =>
    b.coffeeId !== null ? (twins.get(b.coffeeId) ?? String(b.coffeeId))
      : b.bqBean ? `${(b.bqBean.roaster ?? '').toLowerCase()}|${b.bqBean.name.toLowerCase()}` : null;
  const roasters = new Set(inP.flatMap((b) => (b.roaster ? [b.roaster] : [])));
  return {
    brews: inP.length,
    coffees: new Set(inP.map(coffeeOf).filter((k) => k !== null)).size,
    roasters: roasters.size,
    newRoasters: [...roasters].filter((r) => inPeriod(firsts.get(r)!, p)).length,
    grams: inP.reduce((s, b) => s + (b.dose ?? 0), 0),
    spend: added.reduce((s, g) => s + (g.cost ?? 0), 0),
    avgRating: enoughRated(rated.length) ? mean(rated) : null,
    rated: rated.length,
    bagsAdded: added.length,
    gramsAdded: added.reduce((s, g) => s + (g.amountG ?? 0), 0),
    bagsFinished: bags.filter((g) => isFinished(g) && inPeriod(g.lastBrew!, p)).length,
    costPerBrew: mean(present(inP.map((b) => b.costPerBrew))),
    brewsPerDay: inP.length && days ? inP.length / days : null,
    avgDose: mean(inP.flatMap((b) => (b.dose ? [b.dose] : []))),
    // Negative rest = a brew logged before its bag's roast date: missing, like dose 0.
    avgRestDays: mean(inP.flatMap((b) => (b.restDays !== null && b.restDays >= 0 ? [b.restDays] : []))),
    avgBrewTime: mean(present(inP.map((b) => b.brewTimeSeconds))),
    avgBagSize: mean(added.flatMap((g) =>
      g.amountG !== null && g.amountG > 0 ? [g.amountG] : [])),
    avgTempC: mean(present(inP.map((b) => b.tempC)))
  };
}

// The dose, brew time and temperature averages per brew group (Averages tiles). Null when the period's brews
// hold fewer than `min` groups: with one, the tiles' own averages already are the group's.
export function groupAverages(brews: readonly BrewFact[], p: Period, min = 2) {
  const rows = byGroup(brews.filter((b) => inPeriod(b.localDate, p)), (bs, group) => {
    const t = overviewTiles(bs, [], p, 'all');
    return { group, avgDose: t.avgDose, avgBrewTime: t.avgBrewTime, avgTempC: t.avgTempC };
  }).map((r) => r.result);
  return rows.length >= min ? rows : null;
}

// `paced`: base is the other window's pace over this window's days, not its own value.
export type Delta = { abs: number; pct: number; base: number; paced?: true } | null;

// No change without a previous value to compare to (a % from 0 or below is meaningless).
// `base` is the value the change is measured against.
export function tileDelta(cur: number | null, prev: number | null): Delta {
  if (cur === null || prev === null || prev <= 0) return null;
  return { abs: cur - prev, pct: ((cur - prev) / prev) * 100, base: prev };
}

// Windows of different tracked lengths (trackedDays): a total's baseline becomes its
// pace over the period's days, total × curDays / prevDays; averages compare as they are.
// `pace` false compares totals raw regardless (same-length windows that are fully tracked).
export function compareTiles<K extends string = keyof OverviewTiles>(
  cur: Record<K, number | null>, prev: Record<K, number | null>, curDays: number, prevDays: number, pace = true,
  kind: Record<K, 'total' | 'average'> = TILE_KIND as unknown as Record<K, 'total' | 'average'>
): { deltas: Record<K, Delta>; scaled: boolean } {
  const scaled = pace && curDays !== prevDays;
  const base = (k: K) =>
    !scaled || kind[k] === 'average' ? prev[k] : prevDays ? ((prev[k] ?? 0) * curDays) / prevDays : null;
  const keys = Object.keys(cur) as K[];
  const deltas = Object.fromEntries(keys.map((k) => {
    const d = tileDelta(cur[k], base(k));
    return [k, d && scaled && kind[k] !== 'average' ? { ...d, paced: true } : d];
  }));
  return { deltas: deltas as Record<K, Delta>, scaled };
}

export interface Consumption {
  perDay: number | null; // g
  perWeek: number | null;
  perMonth: number | null;
  daysToClear: number | null;
  clearBy: string | null; // 'YYYY-MM-DD'
}

// Grams logged per bag (coffeeId → sum of doses).
export function loggedGrams(brews: readonly BrewFact[]): Map<number, number> {
  const m = new Map<number, number>();
  for (const b of brews) if (b.coffeeId !== null) m.set(b.coffeeId, (m.get(b.coffeeId) ?? 0) + (b.dose ?? 0));
  return m;
}

export const remaining = (b: BagFact, logged: Map<number, number>) =>
  Math.max(0, (b.amountG ?? 0) - (logged.get(b.id) ?? 0));

// A finished bag: archived with a last brew (callers add their own in-period check on lastBrew).
export const isFinished = (b: BagFact): boolean => b.status === 'archive' && b.lastBrew !== null;

// Grams on hand: what's left of the open and backlog bags (bag weight minus doses logged so far,
// floored at 0). One rule for Overview, the Consumption tab and Right now.
export const gramsOnHand = (bags: readonly BagFact[], brews: readonly BrewFact[]): number => {
  const logged = loggedGrams(brews);
  return bags.reduce((g, b) => g + (b.status === 'archive' ? 0 : remaining(b, logged)), 0);
};

export type RightNow = {
  openedG: number; unopenedG: number; onHandG: number; finishedG: number;
  opened: number; unopened: number; onHand: number; finished: number;
};

// Overview's Right now (ports the old Weight + Bag Count tiles): a snapshot by status, plus bags
// finished in `p` (archived, last brew in it; the Bags finished rule), which splits per person.
export function rightNow(bags: readonly BagFact[], brews: readonly BrewFact[], p: Period, size = 1): RightNow {
  const logged = loggedGrams(brews);
  const by = (s: BagFact['status']) => bags.filter((b) => b.status === s);
  const [open, backlog] = [by('open'), by('backlog')];
  const done = bags.filter((b) => isFinished(b) && inPeriod(b.lastBrew!, p));
  const g = (bs: BagFact[]) => bs.reduce((s, b) => s + remaining(b, logged), 0);
  return {
    openedG: g(open), unopenedG: g(backlog), onHandG: g(open) + g(backlog),
    finishedG: done.reduce((s, b) => s + (b.amountG ?? 0), 0) / size,
    opened: open.length, unopened: backlog.length, onHand: open.length + backlog.length, finished: done.length / size
  };
}

// A total's change vs a window of another tracked length: the base becomes its pace over this
// window's days (the compareTiles rule); averages and same-length windows compare raw.
export function paceDelta(cur: number | null, prev: number | null, curDays: number, prevDays: number, pace: boolean): Delta {
  if (!pace || curDays === prevDays) return tileDelta(cur, prev);
  const d = prevDays && prev !== null ? tileDelta(cur, (prev * curDays) / prevDays) : null;
  return d && { ...d, paced: true };
}

// Measured rate: grams brewed in `p` over its tracked days (the brews-per-day rule), ÷ size
// per person. Time to clear: on hand ÷ that rate, rounded up (multiplied out first, so an
// exact multiple doesn't gain a day from float error), plus the clear-by date.
export function consumption(
  brews: readonly BrewFact[], p: Period, dataStart: string | null, today: string, onHandG: number, size = 1
): Consumption {
  const grams = brews.reduce((g, b) => g + (inPeriod(b.localDate, p) ? (b.dose ?? 0) : 0), 0);
  const days = trackedDays(p, dataStart, today);
  const perDay = grams > 0 && days > 0 ? grams / days / size : null;
  const daysToClear = perDay !== null && onHandG > 0 ? Math.ceil((onHandG * days * size) / grams) : null;
  return {
    perDay,
    perWeek: perDay === null ? null : perDay * 7,
    perMonth: perDay === null ? null : perDay * 30.44,
    daysToClear,
    clearBy: daysToClear === null ? null : addDays(today, daysToClear)
  };
}

// `unlinked`: the name is the brew's BQ bean, which isn't linked to a coffee.
export type RecentBrew = { id: number; name: string | null; slug: string | null; roaster: string | null; date: string; rating: number | null; unlinked?: boolean; tip: Tip };
export type RecentBag = { id: number; name: string; slug: string | null; roaster: string; finished: string; days: number; rating: number | null; tip: Tip };

// Overview's Recent panel: the household's last 10 brews and last 10 bags finished, newest first,
// regardless of period or people. A bag's days open count calendar days from its start to its last
// brew, both included (opened and finished the same day = 1). The start is the earlier of opened_date
// and the first brew: opened_date is when the bag was marked Open in the app, which is often days
// after its first brew. A bag with neither date is skipped.
export function recent(brews: readonly BrewFact[], bags: readonly BagFact[], n = 10, ctx: RecentCtx = {}): { brews: RecentBrew[]; bags: RecentBag[] } {
  const byId = new Map(bags.map((b) => [b.id, b]));
  const c = { ...ctx, all: ctx.all ?? brews };
  const shownBrews = brews.slice(-n).reverse();
  const shownBags = bags
    .filter((g) => isFinished(g) && g.firstBrew) // open day is always the first brew (user): status 'open' isn't a physical opening
    .sort((a, b) => b.lastBrew!.localeCompare(a.lastBrew!) || b.id - a.id)
    .slice(0, n);
  const x = ctx.extra?.(shownBrews.map((b) => b.id), shownBags.map((g) => g.id)) ?? { brews: new Map(), bags: new Map() };
  return {
    brews: shownBrews.map((b) => {
      const g = b.coffeeId === null ? undefined : byId.get(b.coffeeId);
      const bq = g ? null : b.bqBean;
      const name = g?.name ?? bq?.name ?? null;
      return {
        id: b.id, name, slug: g?.slug ?? null, roaster: g?.roaster ?? b.roaster ?? bq?.roaster ?? null, date: b.localDate, rating: b.rating,
        ...(bq ? { unlinked: true } : {}), tip: brewTip(b, name, g, c, x.brews.get(b.id))
      };
    }),
    bags: shownBags.map((g) => ({
      id: g.id, name: g.name, slug: g.slug, roaster: g.roaster, finished: g.lastBrew!, days: Math.max(1, daysBetween(g.firstBrew!, g.lastBrew!) + 1), rating: g.bagRating,
      tip: bagTip(g, c, x.bags.get(g.id))
    }))
  };
}
