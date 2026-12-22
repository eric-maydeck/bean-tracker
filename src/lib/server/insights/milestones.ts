import { enoughRated } from '#lib/sample.ts';
import { R } from '#lib/paths.ts';
import { BREWER_LABEL, brewerKindLabel, type Kind, type Ratings } from '#lib/insightsUrl.ts';
import type { BrewFact, BagFact } from './facts';
import { countsForRating, RATINGS_SETTLED_FROM } from './ratings';
import { addMonths, daysBetween, inPeriod, type Period } from './time';
import { isFinished } from './overview';
import { BREW_KEY } from './leaderboards';
import { twinKeys } from './likeGroup';
import { brewHolder, groupBy, type Holder } from './records';

export interface Ladder { early: number[]; steps: [until: number, step: number][]; then: number }
export type LadderKey = 'brews' | 'kgBrewed' | 'kgBought' | 'bagsBought' | 'bagsFinished' | 'coffees'
  | 'perRoaster' | 'perOrigin' | 'mileage' | 'waterL' | 'nines' | 'streak';

// Thresholds grow as the numbers do (user, 2026-10-11). Tuning a step is a one-line edit.
export const LADDERS: Record<LadderKey, Ladder> = {
  brews: { early: [1, 10, 50, 100, 250, 500, 1000], steps: [[10000, 500]], then: 1000 },
  kgBrewed: { early: [1, 2, 5, 10], steps: [[50, 5], [100, 10], [500, 50]], then: 100 },
  kgBought: { early: [1, 2, 5, 10], steps: [[50, 5], [100, 10], [500, 50]], then: 100 },
  bagsBought: { early: [1, 10, 25, 50, 100], steps: [[500, 50]], then: 100 },
  bagsFinished: { early: [1, 10, 25, 50, 100], steps: [[500, 50]], then: 100 },
  coffees: { early: [1, 10, 25, 50, 100], steps: [[500, 50]], then: 100 },
  nines: { early: [1, 10, 25, 50, 100], steps: [[500, 50]], then: 100 },
  perRoaster: { early: [10, 25, 50, 100], steps: [[500, 50]], then: 100 },
  perOrigin: { early: [10, 25, 50, 100], steps: [[500, 50]], then: 100 },
  mileage: { early: [100, 250, 500, 1000], steps: [[5000, 500]], then: 1000 },
  waterL: { early: [10, 50, 100, 200, 500], steps: [], then: 250 },
  streak: { early: [7, 14, 30, 50, 100, 150, 365], steps: [], then: 365 }
};

export function* ladder(l: Ladder): Generator<number> {
  yield* l.early;
  let t = l.early[l.early.length - 1];
  for (const [until, step] of l.steps) while (t + step <= until) yield (t += step);
  for (;;) yield (t += l.then);
}
export function thresholds(l: Ladder, upTo: number): number[] {
  const out: number[] = [];
  for (const t of ladder(l)) { if (t > upTo) break; out.push(t); }
  return out;
}
export const crossed = (l: Ladder, before: number, after: number) => thresholds(l, after).filter((t) => t > before);
export function nextThreshold(l: Ladder, value: number): number {
  for (const t of ladder(l)) if (t > value) return t;
  return Infinity; // unreachable: ladders are endless
}

// Brew days don't fit one ladder: 1, 7, 30, 100, 200, then every 100, plus every 365·k (years).
export function brewDayThresholds(upTo: number): number[] {
  const out = new Set([1, 7, 30, 100, 200].filter((t) => t <= upTo));
  for (let t = 300; t <= upTo; t += 100) out.add(t);
  for (let t = 365; t <= upTo; t += 365) out.add(t);
  return [...out].sort((a, b) => a - b);
}
const NUM = ['Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
export function brewDayTitle(t: number): string {
  if (t === 7) return 'A week of brew days';
  if (t === 30) return 'A month of brew days';
  if (t === 365) return "A year's worth of brew days";
  if (t % 365 === 0) return `${NUM[t / 365 - 2] ?? t / 365} years' worth of brew days`;
  return `${t} brew day${t === 1 ? '' : 's'}`;
}

export interface MilestoneEvent {
  date: string; kind: Kind; key: string; title: string; detail?: string; href?: string; rating?: true;
  // A brew's detail, split: the coffee (links by href) and the brewer (links to its Gear card by brewerKey). dripper is the card's name, resolved to brewerKey by milestonesTab.
  coffee?: string; unlinked?: true; brewer?: string; dripper?: string; brewerKey?: string;
}

export const ordinal = (n: number): string => {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
};

// loadFacts already returns brews in time order; tests and callers may not.
const byTime = (brews: readonly BrewFact[]) => [...brews].sort((a, b) => (a.localTime < b.localTime ? -1 : a.localTime > b.localTime ? 1 : 0));
// Every milestone links the coffee behind it: the brew or bag that crossed it.
type Link = Pick<MilestoneEvent, 'detail' | 'href' | 'coffee' | 'unlinked' | 'brewer' | 'dripper'>;
interface Step extends Link { date: string; v: number }
const bagLink = (c: BagFact | undefined): Link => (c ? { detail: c.name, coffee: c.name, ...(c.slug ? { href: `${R.coffees}/${c.slug}` } : {}) } : {});
const brewLinker = (bags: readonly BagFact[]) => {
  const byId = new Map(bags.map((b) => [b.id, b]));
  return (b: BrewFact): Link => {
    const c = b.coffeeId === null ? undefined : byId.get(b.coffeeId);
    const bq = b.coffeeId === null ? b.bqBean : null; // a BQ bean with no coffee: named, not linked
    const name = c?.name ?? bq?.name;
    const detail = [name, b.brewer].filter(Boolean).join(' · ');
    return { ...(detail ? { detail } : {}), ...(c?.slug ? { href: `${R.coffees}/${c.slug}` } : {}), ...(name ? { coffee: name } : {}), ...(bq ? { unlinked: true as const } : {}), ...(b.brewer ? { brewer: b.brewer } : {}), ...(b.dripper ? { dripper: b.dripper } : {}) };
  };
};
// The first brew of each day, for day-level milestones (brew days, streaks, anniversaries).
const dayLinks = (brews: readonly BrewFact[], bags: readonly BagFact[]) => {
  const link = brewLinker(bags), m = new Map<string, Link>();
  for (const b of byTime(brews)) if (!m.has(b.localDate)) m.set(b.localDate, link(b));
  return m;
};

// A coffee counts once by roaster + name (twinKeys: a rebought bag is the same coffee), linked or a BQ bean with no coffee.
// Overview's Unique coffees keys it the same way (#298).
export const coffeeKeys = (bags: readonly BagFact[]) => {
  const twins = twinKeys(bags);
  return (b: BrewFact): string | null =>
    b.coffeeId !== null ? twins.get(b.coffeeId) ?? `c${b.coffeeId}` : b.bqBean ? `${(b.bqBean.roaster ?? '').toLowerCase()}|${b.bqBean.name.toLowerCase()}` : null;
};

// Running total over dated steps; one event per threshold crossed, dated at the step that crossed it.
function walk(key: string, steps: Step[], ts: (upTo: number) => number[], title: (t: number) => string, scale = 1): MilestoneEvent[] {
  const out: MilestoneEvent[] = [];
  let total = 0;
  for (const s of [...steps].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
    const before = Math.round((total / scale) * 1e6) / 1e6;
    total += s.v;
    // Weights sum in grams (scale 1000): float kg sums miss exact thresholds (5000 x 20 g = 99.999...).
    const now = Math.round((total / scale) * 1e6) / 1e6;
    for (const t of ts(now).filter((t) => t > before))
      out.push({ date: s.date, kind: 'counts', key: `${key}:${t}`, title: title(t), ...(({ date: _d, v: _v, ...ln }) => ln)(s) });
  }
  return out;
}

// Brews rated 9+ follow Current/All, like the rating Bests.
const nine = (b: BrewFact, ratings: Ratings) => (b.rating ?? 0) >= 9 && countsForRating(b, ratings);
// Rating milestones wait for 10 counted rated brews in the history.
const ratedEnough = (brews: readonly BrewFact[], ratings: Ratings) => enoughRated(brews.filter((b) => countsForRating(b, ratings)).length);
// Count milestones over all-time history: thresholds are the real totals, the caller filters by period.
export function countEvents(brews: readonly BrewFact[], bags: readonly BagFact[], ratings: Ratings): MilestoneEvent[] {
  const sorted = byTime(brews);
  const L = (k: LadderKey) => (upTo: number) => thresholds(LADDERS[k], upTo);
  const link = brewLinker(bags);
  const brewStep = (b: BrewFact, v: number): Step => ({ date: b.localDate, v, ...link(b) });
  const coffeeKey = coffeeKeys(bags);
  const seen = new Set<string>();
  const firstOfCoffee = sorted.filter((b) => { const k = coffeeKey(b); return k !== null && !seen.has(k) && !!seen.add(k); });
  const days = dayLinks(sorted, bags);
  const enoughNines = ratedEnough(brews, ratings);
  const bought = bags.filter((b) => b.purchaseDate);
  return [
    ...walk('brews', sorted.map((b) => brewStep(b, 1)), L('brews'), (t) => `${ordinal(t)} brew`),
    ...walk('kgBrewed', sorted.map((b) => brewStep(b, b.dose ?? 0)), L('kgBrewed'), (t) => `${t}kg brewed`, 1000),
    ...walk('waterL', sorted.map((b) => brewStep(b, b.volumeG ?? 0)), L('waterL'), (t) => `${t}L of water poured`, 1000),
    ...walk('bagsBought', bought.map((b) => ({ date: b.purchaseDate!, v: 1, ...bagLink(b) })), L('bagsBought'), (t) => `${ordinal(t)} bag`),
    ...walk('kgBought', bought.map((b) => ({ date: b.purchaseDate!, v: b.amountG ?? 0, ...bagLink(b) })), L('kgBought'), (t) => `${t}kg bought`, 1000),
    ...walk('bagsFinished', bags.filter(isFinished).map((b) => ({ date: b.lastBrew!, v: 1, ...bagLink(b) })), L('bagsFinished'), (t) => `${t} bags finished`),
    ...walk('coffees', firstOfCoffee.map((b) => brewStep(b, 1)), L('coffees'), (t) => `${t} different coffee${t === 1 ? '' : 's'}`),
    ...walk('nines', sorted.filter((b) => enoughNines && nine(b, ratings)).map((b) => brewStep(b, 1)), L('nines'), (t) => `${ordinal(t)} brew rated 9+`)
      .map((e) => ({ ...e, rating: true as const })),
    ...walk('brewDays', [...days].map(([date, l]) => ({ date, v: 1, ...l })), brewDayThresholds, brewDayTitle)
  ];
}

// Streak thresholds on the day reached; a gap restarts the run. Keys carry the date so a second run
// reaching the same length stays distinct.
export function streakEvents(brewDays: readonly string[], links = new Map<string, Link>()): MilestoneEvent[] {
  const out: MilestoneEvent[] = [];
  let run = 0, prev: string | null = null;
  for (const date of [...new Set(brewDays)].sort()) {
    run = prev !== null && daysBetween(prev, date) === 1 ? run + 1 : 1;
    prev = date;
    for (const t of crossed(LADDERS.streak, run - 1, run))
      out.push({ date, kind: 'streaks', key: `streak:${t}:${date}`, title: `${t}-day streak`, ...links.get(date) });
  }
  return out;
}

const asKind = (k: Kind, ev: MilestoneEvent[]): MilestoneEvent[] => ev.map((e) => ({ ...e, kind: k }));

// First time each roaster, origin, ... shows up; plus Nth roaster / origin ever and bags per roaster / origin.
const FIRSTS: [dim: string, title: (v: string, b: BrewFact) => string, key: (b: BrewFact) => string | null][] = [
  ['roaster', (v) => `First brew from roaster: ${v}`, BREW_KEY.roasters],
  ['origin', (v) => `First brew from origin: ${v}`, BREW_KEY.origins],
  ['process', (v) => `First ${v} coffee`, (b) => (b.processGroup === 'Other / Unknown' ? null : b.processGroup)],
  ['roast', (v) => `First ${v}${/roast/i.test(v) ? '' : ' roast'}`, BREW_KEY.roast],
  ['dripper', (v, b) => b.brewerType === 'espresso' ? `First shot on machine: ${v}` : `First brew with ${brewerKindLabel(b.brewerType).toLowerCase()}: ${v}`, (b) => b.dripper],
  ['filter', (v) => `First brew with filter: ${v}`, BREW_KEY.filter],
  ['grinder', (v) => `First brew with grinder: ${v}`, BREW_KEY.grinder],
  ['basket', (v) => `First brew with basket: ${v}`, BREW_KEY.basket],
  ['water', (v) => `First brew with water: ${v}`, BREW_KEY.water]
];
export function firstEvents(brews: readonly BrewFact[], bags: readonly BagFact[]): MilestoneEvent[] {
  const link = brewLinker(bags);
  const out: MilestoneEvent[] = [];
  const seen = new Set<string>();
  const add = (b: BrewFact, key: string, title: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ date: b.localDate, kind: 'firsts', key, title, ...link(b) });
  };
  for (const b of byTime(brews)) {
    for (const [dim, title, f] of FIRSTS) { const v = f(b); if (v) add(b, `first:${dim}:${v}`, title(v, b)); }
    if (b.decaf) add(b, 'first:decaf', 'First decaf brew');
    if (b.brewerType !== 'other') add(b, `first:type:${b.brewerType}`, `First ${BREWER_LABEL[b.brewerType].toLowerCase()}${b.brewerType === 'batch' ? '' : ' brew'}`);
  }
  const bought = bags.filter((b) => b.purchaseDate).sort((a, b) => a.purchaseDate!.localeCompare(b.purchaseDate!));
  const origin = (b: BagFact) => BREW_KEY.origins({ origin: b.origin } as BrewFact);
  // From the 10th: the first roaster / origin is already a "First brew from roaster: X" event.
  const distinct = (key: (b: BagFact) => string | null, name: string, title: (t: number) => string) =>
    walk(name, [...groupBy(bought, key).values()].map((g) => ({ date: g[0].purchaseDate!, v: 1, ...bagLink(g[0]) })), (n) => thresholds(LADDERS.bagsBought, n).filter((t) => t > 1), title);
  const depth = (key: (b: BagFact) => string | null, name: string, L: Ladder) =>
    [...groupBy(bought, key)].flatMap(([k, g]) => walk(`${name}:${k}`, g.map((b) => ({ date: b.purchaseDate!, v: 1, ...bagLink(b) })), (n) => thresholds(L, n), (t) => `${ordinal(t)} bag from ${k}`));
  return [
    ...out,
    ...asKind('firsts', distinct((b) => b.roaster, 'roasters', (t) => `${ordinal(t)} roaster`)),
    ...asKind('firsts', distinct(origin, 'origins', (t) => `${ordinal(t)} origin`)),
    ...asKind('firsts', depth((b) => b.roaster, 'perRoaster', LADDERS.perRoaster)),
    ...asKind('firsts', depth(origin, 'perOrigin', LADDERS.perOrigin))
  ];
}

// Personal-best brew, best bag (mean of >=3 counted ratings) and busiest-day records, as they were broken.
export function bestEvents(brews: readonly BrewFact[], bags: readonly BagFact[], ratings: Ratings): MilestoneEvent[] {
  const link = brewLinker(bags);
  const byId = new Map(bags.map((b) => [b.id, b]));
  const out: MilestoneEvent[] = [];
  const perBag = new Map<number, number[]>();
  let bestBrew = -Infinity, bestBag = -Infinity, busiest = 0, dayCount = 0;
  const sorted = byTime(brews);
  const enoughBrews = ratedEnough(brews, ratings);
  sorted.forEach((b, i) => {
    if (b.coffeeId !== null && countsForRating(b, ratings)) {
      const r = b.rating!;
      if (r > bestBrew && enoughBrews) { bestBrew = r; out.push({ date: b.localDate, kind: 'bests', key: `best:brew:${r}`, title: `New best brew: ${r}`, rating: true, ...link(b) }); }
      const xs = perBag.get(b.coffeeId) ?? perBag.set(b.coffeeId, []).get(b.coffeeId)!;
      xs.push(r);
      const m = xs.reduce((s, x) => s + x, 0) / xs.length;
      if (xs.length >= 3 && m > bestBag + 1e-9) {
        bestBag = m;
        out.push({ date: b.localDate, kind: 'bests', key: `best:bag:${b.coffeeId}:${b.localTime}`, title: `New best bag: mean ${m.toFixed(2)}`, rating: true, ...bagLink(byId.get(b.coffeeId)) });
      }
    }
    dayCount++;
    if (sorted[i + 1]?.localDate !== b.localDate) { // end of the day
      if (dayCount > busiest) { // the first day only sets the bar
        if (busiest > 0) out.push({ date: b.localDate, kind: 'bests', key: `best:day:${dayCount}`, title: `Busiest day: ${dayCount} brew${dayCount > 1 ? 's' : ''}`, ...link(b) });
        busiest = dayCount;
      }
      dayCount = 0;
    }
  });
  return out;
}

// Dripper, filter and water mileage (no dripper+filter combos: they repeat the dripper's).
const GEAR: [dim: string, key: (b: BrewFact) => string | null, verb: string][] = [
  ['dripper', (b) => b.dripper, 'on'], ['filter', BREW_KEY.filter, 'with'], ['water', BREW_KEY.water, 'with']
];
export function gearEvents(brews: readonly BrewFact[], bags: readonly BagFact[] = []): MilestoneEvent[] {
  const sorted = byTime(brews), link = brewLinker(bags);
  return GEAR.flatMap(([dim, key, verb]) => [...groupBy(sorted, key)].flatMap(([k, g]) =>
    asKind('gear', walk(`mileage:${dim}:${k}`, g.map((b) => ({ date: b.localDate, v: 1, ...link(b) })), (n) => thresholds(LADDERS.mileage, n), (t) => `${ordinal(t)} ${dim === 'dripper' && g.some((b) => b.brewerType === 'espresso') ? 'shot' : 'brew'} ${verb} ${k}`))));
}

const span = (m: number) => { const n = m % 12 ? m : m / 12, u = m % 12 ? 'month' : 'year'; return `${n} ${u}${n > 1 ? 's' : ''}`; };
export function anniversaryEvents(brews: readonly BrewFact[], bags: readonly BagFact[], today: string): MilestoneEvent[] {
  const out: MilestoneEvent[] = [];
  const days = dayLinks(brews, bags); // the coffee brewed that day, if any
  const mark = (key: string, start: string, ms: number[], title: (s: string) => string) => {
    for (const m of ms) { const date = addMonths(start, m); if (date <= today) out.push({ date, kind: 'anniversaries', key: `${key}:${m}`, title: title(span(m)), ...days.get(date) }); }
  };
  const years = (start: string) => Array.from({ length: Math.max(0, Math.floor(daysBetween(start, today) / 365)) + 1 }, (_, i) => 12 * (i + 1));
  const bought = bags.filter((b) => b.purchaseDate);
  const firstOf = (xs: BagFact[]) => xs.reduce((m, b) => (b.purchaseDate! < m ? b.purchaseDate! : m), xs[0].purchaseDate!);
  const sorted = byTime(brews);
  if (bought.length) { const s = firstOf(bought); mark('ann:bag', s, [1, 3, 6, ...years(s)], (t) => `${t} since the first bag`); }
  if (sorted.length) { const s = sorted[0].localDate; mark('ann:brew', s, [1, 3, 6, ...years(s)], (t) => `${t} since the first brew`); }
  for (const [r, g] of groupBy(bought, (b) => b.roaster))
    if (g.length >= 5) mark(`ann:roaster:${r}`, firstOf(g), years(firstOf(g)), (t) => `${t} with ${r}`);
  for (const [dim, key] of GEAR) for (const [k, g] of groupBy(sorted, key))
    if (daysBetween(g[g.length - 1].localDate, today) <= 60) mark(`ann:${dim}:${k}`, g[0].localDate, years(g[0].localDate), (t) => `${t} with ${k}`);
  mark('ann:ratings', RATINGS_SETTLED_FROM, [6, 12], (t) => `${t} of the Current rating scale`);
  return out;
}

export interface MilestonesCtx { period: Period; prev: Period | null; ratings: Ratings; kinds?: Kind[]; today: string; gearKeys?: ReadonlyMap<string, string> } // gearKeys: `kind\0name` to the Gear card key
type Summary = { total: number; firsts: number; bests: number };
export interface MilestonesTab {
  months: { month: string; events: MilestoneEvent[] }[]; // 'YYYY-MM', newest first; events newest first
  summary: Summary;
  summaryPrev: Summary | null;
  nextUp: { key: string; label: string; value: number; target: number }[]; // closest first
  totals: { key: string; label: string; value: number; unit?: string }[]; // all-time, one per count ladder
  onThisDay: { holder: Holder; rating: number | null; brewer: string | null } | null;
}

export function milestonesTab(brews: readonly BrewFact[], bags: readonly BagFact[], c: MilestonesCtx): MilestonesTab {
  const sorted = byTime(brews);
  const all = [
    ...countEvents(brews, bags, c.ratings), ...streakEvents(brews.map((b) => b.localDate), dayLinks(brews, bags)), ...firstEvents(brews, bags),
    ...bestEvents(brews, bags, c.ratings), ...gearEvents(brews, bags), ...anniversaryEvents(brews, bags, c.today)
  ].map(({ dripper, ...e }) => { // no card, no link
    const key = dripper && c.gearKeys?.get(`dripper\0${dripper}`);
    return key ? { ...e, brewerKey: key } : e;
  });
  // The kind chips filter the feed only: the summary counts every kind (user, 2026-10-11), so
  // counts for unselected kinds invite a look.
  const within = (p: Period) => all.filter((e) => inPeriod(e.date, p));
  const summarize = (evs: MilestoneEvent[]): Summary =>
    ({ total: evs.length, firsts: evs.filter((e) => e.kind === 'firsts').length, bests: evs.filter((e) => e.kind === 'bests').length });
  const months = new Map<string, MilestoneEvent[]>();
  for (const e of within(c.period).filter((e) => !c.kinds || c.kinds.includes(e.kind)).reverse().sort((a, b) => b.date.localeCompare(a.date))) {
    const m = e.date.slice(0, 7);
    (months.get(m) ?? months.set(m, []).get(m)!).push(e);
  }

  const days = [...new Set(sorted.map((b) => b.localDate))];
  let streak = 0; // the run ending today or yesterday
  if (days.length && daysBetween(days[days.length - 1], c.today) <= 1) {
    streak = 1;
    for (let i = days.length - 2; i >= 0 && daysBetween(days[i], days[i + 1]) === 1; i--) streak++;
  }
  const kg = (g: number) => Math.round(g / 100) / 10;
  const sum = <T>(xs: readonly T[], f: (x: T) => number | null) => xs.reduce((s, x) => s + (f(x) ?? 0), 0);
  const bought = bags.filter((b) => b.purchaseDate);
  const kgBrewed = kg(sum(sorted, (b) => b.dose));
  const coffees = new Set(sorted.map(coffeeKeys(bags)).filter((x) => x !== null)).size;
  const totals = [
    { key: 'brews', label: 'Brews', value: sorted.length },
    { key: 'kgBrewed', label: 'Coffee brewed', value: kgBrewed, unit: 'kg' },
    { key: 'waterL', label: 'Water poured', value: kg(sum(sorted, (b) => b.volumeG ?? null)), unit: 'L' },
    { key: 'bagsBought', label: 'Bags bought', value: bought.length },
    { key: 'kgBought', label: 'Coffee bought', value: kg(sum(bought, (b) => b.amountG)), unit: 'kg' },
    { key: 'bagsFinished', label: 'Bags finished', value: bags.filter(isFinished).length },
    { key: 'coffees', label: 'Different coffees', value: coffees },
    ...(ratedEnough(brews, c.ratings) ? [{ key: 'nines', label: 'Brews rated 9+', value: sorted.filter((b) => nine(b, c.ratings)).length }] : []),
    { key: 'brewDays', label: 'Brew days', value: days.length }
  ];
  const L = (key: string, label: string, ladder: Ladder, value: number) => ({ key, label, value, target: nextThreshold(ladder, value) });
  const nextUp = [
    L('brews', 'Brews', LADDERS.brews, sorted.length),
    L('kgBrewed', 'kg brewed', LADDERS.kgBrewed, kgBrewed),
    L('bagsBought', 'Bags bought', LADDERS.bagsBought, bought.length),
    L('coffees', 'Different coffees', LADDERS.coffees, coffees),
    L('roasters', 'Roasters', LADDERS.bagsBought, new Set(bought.map((b) => b.roaster)).size),
    L('streak', 'Day streak', LADDERS.streak, streak),
    { key: 'brewDays', label: 'Brew days', value: days.length, target: brewDayThresholds(days.length + 366).find((t) => t > days.length)! }
  ].sort((a, b) => b.value / b.target - a.value / a.target).slice(0, 6);

  const ago = addMonths(c.today, -12);
  const top = sorted.length && sorted[0].localDate <= ago
    ? sorted.filter((b) => b.localDate === ago && (b.coffeeId !== null || b.bqBean)).sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1))[0] : undefined;
  return {
    months: [...months].map(([month, events]) => ({ month, events })),
    summary: summarize(within(c.period)),
    summaryPrev: c.prev ? summarize(within(c.prev)) : null,
    nextUp,
    totals,
    onThisDay: top ? { holder: brewHolder(bags, { ...top, brewer: null }), rating: ratedEnough(brews, c.ratings) ? top.rating : null, brewer: top.brewer } : null
  };
}
