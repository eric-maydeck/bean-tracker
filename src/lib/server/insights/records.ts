import { R } from '#lib/paths.ts';
import { usd } from '#lib/money.ts';
import { brewerListLabel, type Avg, type Board, type BrewerType, type BrewGroup, type Ratings } from '#lib/insightsUrl.ts';
import { shotSummary } from '#lib/shotSummary.ts';
import { grindOf, grindValue, groupsOf, restDays, type BrewFact, type BagFact } from './facts';
import { BREW_KEY, boardBrews, leaderboard } from './leaderboards';
import { labFn, speedTab } from './lab';
import { likeGaps, twinKeys, type Like } from './likeGroup';
import { isFinished } from './overview';
import { bagSizes, countsForRating, ratedGroups } from './ratings';
import { BAG_MIN_BREWS, enoughRated, single } from '#lib/sample.ts';
import { daysBetween, inPeriod, type Period } from './time';

// unlinked: a BQ bean with no coffee on the site (named, never linked).
export interface Holder { label: string; sub?: string; href?: string; date: string; unlinked?: true }
// mean / ppg: a Best value pick's parts (its value is their ratio), for display. A "less your
// style" pick ranks by its adjusted delta (value) and shows its raw one (mean).
export interface Candidate { value: number; holder: Holder; detail?: string; mean?: number; ppg?: number }
export interface RecordPick { value: number; holder: Holder; detail?: string; mean?: number; ppg?: number; ties: Holder[] }
export type Section = 'taste' | 'volume' | 'freshness' | 'money' | 'extremes' | 'gentle';
export type Fmt = 'rating' | 'count' | 'grams' | 'days' | 'gpd' | 'money' | 'ppg' | 'clock'
  | 'seconds' | 'ratio' | 'sd' | 'grind' | 'ml' | 'value' | 'delta';
export interface RecordDef {
  key: string; section: Section; label: string; fmt: Fmt;
  dir: 'max' | 'min';
  rating?: true; // follows Current/All
  perDay?: true; // divided by household size under people=person
  scope?: 'alltime' | 'now'; // ignores Period (badge "All-time" / "Now")
  dialIn?: true; // about dial-in: reads the unscored brews (Once dialed exempts it)
  bought?: true; // bag-level money: only bags purchased in the window
  group?: BrewGroup; // a per-brew-group variant (recordsTab): the picked group's brews only
  run: (c: RecCtx) => Candidate[];
}
export interface RecCtx {
  brews: readonly BrewFact[]; // already filtered to the window, brewer and nothing else
  bags: readonly BagFact[];
  ratings: Ratings;
  today: string;
  real?: ReadonlyMap<BrewFact, { pos: number; of: number }>; // each rated brew's place among its whole bag's (see realPositions)
}
export interface RecordTile extends RecordPick {
  key: string; section: Section; label: string; fmt: Fmt; rating: boolean; dialIn: boolean; perDay: boolean;
  scope?: 'alltime' | 'now';
  group?: BrewGroup; // set on the brew extremes read from one group (2+ groups in view): the picked one
  whole: boolean;
  allTime: RecordPick | null; // null = the period holder IS the all-time record (show the badge)
  was: RecordPick | null; // compare window's holder (null without Compare or when it had none)
}
export interface RecordsTab {
  sections: { key: Section; tiles: RecordTile[] }[]; // empty sections omitted
  topBrews: { rating: number; holder: Holder; brewer: string | null; roaster: string | null }[]; // ≤ 50, best first (10 shown, or top=20|50)
  topCoffees: { mean: number; brews: number; holder: Holder; like?: { gap: number; label: string } }[]; // ≤ 50 bags by mean rating, like Best bag (topc)
  perfectTens: { holder: Holder; count: number }[]; // every bag with a counted 10 in the period, most first
  coversAll: boolean; // the period spans the first to the last (filtered) brew: every record is all-time
}
export interface BagStat {
  coffeeId: number; rated: number[]; brews: BrewFact[]; // in brew order
  size: number; // bagSizes: rated brews, dial-in ones included (the one-bag rule's count)
  mean: number | null; sd: number | null; grams: number; first: string; last: string;
  pos: number[]; of: number; // parallel to `rated`: the rating's real place among the bag's rated brews, and their count
}

// tie orders tied holders before the date fallback (default: earliest first).
export function pick(cands: readonly Candidate[], dir: 'max' | 'min', tie: (a: Holder, b: Holder) => number = () => 0): RecordPick | null {
  if (!cands.length) return null;
  const better = (a: number, b: number) => (dir === 'max' ? a > b : a < b);
  let best = cands[0].value;
  for (const c of cands) if (better(c.value, best)) best = c.value;
  // Float noise (means) mustn't split a tie.
  const tied = cands.filter((c) => Math.abs(c.value - best) < 1e-9)
    .sort((a, b) => tie(a.holder, b.holder) || a.holder.date.localeCompare(b.holder.date));
  // Brew-level records (one candidate per brew or window) can tie one bag with itself: name it once.
  const seen = new Set<string>();
  const ties = tied.filter((c) => { const k = c.holder.href ?? (c.holder.unlinked ? `bq:${c.holder.label}|${c.holder.sub ?? ''}` : c.holder.label); return !seen.has(k) && !!seen.add(k); });
  return { ...ties[0], value: best, ties: ties.slice(1).map((c) => c.holder) };
}

// Bags by id, cached per bags array: callers look bags up inside loops.
const bagMaps = new WeakMap<readonly BagFact[], Map<number, BagFact>>();
export const bagIndex = (bags: readonly BagFact[]): ReadonlyMap<number, BagFact> =>
  bagMaps.get(bags) ?? bagMaps.set(bags, new Map(bags.map((b) => [b.id, b]))).get(bags)!;
const bagById = (bags: readonly BagFact[], id: number | null) => (id === null ? undefined : bagIndex(bags).get(id));
export const bagHolder = (bags: readonly BagFact[], id: number | null, date: string, sub?: string): Holder => {
  const b = bagById(bags, id);
  return { label: b?.name ?? `Bag ${id}`, sub: sub ?? b?.roaster, ...(b?.slug ? { href: `${R.coffees}/${b.slug}` } : {}), date };
};
// A single-brew holder's detail: the shot summary (espresso/soup) first, then the record's own text.
const brewDetail = (b: BrewFact, d?: string | null): { detail?: string } => {
  const t = [shotSummary(b), d].filter(Boolean).join(' · ');
  return t ? { detail: t } : {};
};
export const brewHolder = (bags: readonly BagFact[], b: BrewFact): Holder => {
  const sub = (roaster: string | null | undefined) => [roaster, b.brewer].filter(Boolean).join(' · ') || undefined;
  return b.coffeeId === null && b.bqBean
    ? { label: b.bqBean.name, sub: sub(b.roaster ?? b.bqBean.roaster), date: b.localDate, unlinked: true }
    : bagHolder(bags, b.coffeeId, b.localDate, sub(b.roaster));
};
const minutes = (lt: string) => Number(lt.slice(11, 13)) * 60 + Number(lt.slice(14, 16));
// Clock records count from a 04:00 day start: a 00:40 brew is a late night (24:40), not an early bird.
const lateMinutes = (lt: string) => { const m = minutes(lt); return m < 240 ? m + 1440 : m; };
const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
const sd = (xs: number[]) => { const m = mean(xs); return Math.sqrt(mean(xs.map((x) => (x - m) ** 2))); };
export const groupBy = <T, K>(xs: readonly T[], key: (x: T) => K | null | undefined): Map<K, T[]> => {
  const m = new Map<K, T[]>();
  for (const x of xs) { const k = key(x); if (k !== null && k !== undefined) (m.get(k) ?? m.set(k, []).get(k)!).push(x); }
  return m;
};
const distinct = (xs: (string | null)[]) => new Set(xs.filter((x) => x !== null)).size;

// A brew filter must not renumber a bag's brews: positions are among the bag's rated brews before the brew filters.
export function realPositions(whole: readonly BrewFact[], ratings: Ratings): Map<BrewFact, { pos: number; of: number }> {
  const out = new Map<BrewFact, { pos: number; of: number }>();
  for (const bs of groupBy(whole, (b) => b.coffeeId).values()) {
    const r = bs.filter((b) => countsForRating(b, ratings));
    r.forEach((b, i) => out.set(b, { pos: i + 1, of: r.length }));
  }
  return out;
}

export function bagStats(brews: readonly BrewFact[], ratings: Ratings, real?: RecCtx['real']): Map<number, BagStat> {
  const out = new Map<number, BagStat>();
  const sizes = bagSizes(brews, ratings);
  for (const [id, bs] of groupBy(brews, (b) => b.coffeeId)) {
    const counted = bs.filter((b) => countsForRating(b, ratings));
    const rated = counted.map((b) => b.rating!);
    out.set(id as number, {
      coffeeId: id as number, rated, pos: counted.map((b, i) => real?.get(b)?.pos ?? i + 1), of: real?.get(counted[0])?.of ?? rated.length, size: sizes.get(id as number) ?? 0, brews: bs,
      mean: rated.length ? mean(rated) : null, sd: rated.length ? sd(rated) : null,
      grams: bs.reduce((s, b) => s + (b.dose && b.dose > 0 ? b.dose : 0), 0),
      first: bs[0].localDate, last: bs[bs.length - 1].localDate
    });
  }
  return out;
}

// Date of the bag's last counted rated brew: the moment its rating record was set.
const lastRatedDate = (s: BagStat, ratings: Ratings) =>
  [...s.brews].reverse().find((b) => countsForRating(b, ratings))?.localDate ?? s.last;

// Each record def runs per window, and many defs share a RecCtx (see recordsTab's ctx): what they all
// recompute (bag stats, brew holders, boards, last dates, speeds) is computed once per ctx. Weak, so a ctx's results go with it.
const memos = new WeakMap<RecCtx, Map<string, unknown>>();
const memo = <T>(c: RecCtx, key: string, f: () => T): T => {
  const m = memos.get(c) ?? memos.set(c, new Map()).get(c)!;
  if (!m.has(key)) m.set(key, f());
  return m.get(key) as T;
};
const statsOf = (c: RecCtx) => memo(c, 'stats', () => bagStats(c.brews, c.ratings, c.real));
const holderOf = (c: RecCtx, b: BrewFact): Holder => {
  const m = memo(c, 'holders', () => new Map<BrewFact, Holder>());
  let h = m.get(b);
  if (!h) m.set(b, h = brewHolder(c.bags, b));
  return h;
};

// One candidate per bag with at least `min` counted rated brews.
const perBag = (c: RecCtx, min: number, f: (s: BagStat, id: number) => Omit<Candidate, 'holder'> | null): Candidate[] =>
  [...statsOf(c).values()].flatMap((s) => {
    if (s.size < min || !s.rated.length) return [];
    const r = f(s, s.coffeeId);
    return r ? [{ ...r, holder: bagHolder(c.bags, s.coffeeId, lastRatedDate(s, c.ratings)) }] : [];
  });

const g = (n: number) => `${n < 100 ? +n.toFixed(1) : Math.round(n)}g`;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const rangeOf = (xs: number[]) => `${Math.min(...xs)}–${Math.max(...xs)}`;

// Bags with at least one counted 10, by how many (holder date = the bag's latest counted rating).
const tens = (c: RecCtx): Candidate[] => perBag(c, 1, (s) => {
  const n = s.rated.filter((x) => x === 10).length;
  return n ? { value: n } : null;
});

const dialed = (xs: number[]) => mean([...xs].sort((a, b) => b - a).slice(0, Math.ceil(xs.length / 2)));

// Per-day groups of brews, as candidates (day record holders are the day itself).
const perDay = (c: RecCtx, f: (bs: BrewFact[], day: string) => Omit<Candidate, 'holder'> | null): Candidate[] =>
  [...groupBy(c.brews, (b) => b.localDate)].flatMap(([day, bs]) => {
    const r = f(bs, day as string);
    return r ? [{ ...r, holder: { label: day as string, date: day as string } }] : [];
  });

// Rolling 24 h windows starting at each brew (start inclusive, +24 h exclusive).
const rolling = (c: RecCtx, f: (w: BrewFact[]) => number): Candidate[] => {
  const { bs, t } = memo(c, 'byTime', () => {
    const bs = [...c.brews].sort((a, b) => (a.localTime < b.localTime ? -1 : a.localTime > b.localTime ? 1 : 0));
    return { bs, t: bs.map((b) => Date.parse(`${b.localTime}:00Z`)) };
  });
  const out: Candidate[] = [];
  let j = 0;
  bs.forEach((b, i) => {
    if (j < i) j = i;
    while (j < bs.length && t[j] - t[i] < 864e5) j++;
    if (named(b)) out.push({ value: f(bs.slice(i, j)), holder: holderOf(c, b) });
  });
  return out;
};

// Brews that can name a bag: brew-held records skip the rest.
const held = (c: RecCtx) => c.brews.filter((b) => b.coffeeId !== null);
// Brew-level records also count a brew whose BQ bean has no coffee on the site (named, not linked).
const named = (b: BrewFact) => b.coffeeId !== null || !!b.bqBean;
const heldOrNamed = (c: RecCtx) => c.brews.filter(named);

const clock = (c: RecCtx, only: (b: BrewFact) => boolean): Candidate[] =>
  heldOrNamed(c).filter((b) => !b.backfilled && only(b)).map((b) => ({ value: lateMinutes(b.localTime), holder: holderOf(c, b) }));

const bagCount = (c: RecCtx, f: (s: BagStat) => number): Candidate[] =>
  [...statsOf(c).values()].map((s) => ({ value: f(s), holder: bagHolder(c.bags, s.coffeeId, s.last) }));

const taste = (key: string, label: string, dir: 'max' | 'min', fmt: Fmt, run: RecordDef['run']): RecordDef =>
  ({ key, section: 'taste', label, fmt, dir, rating: true, run });
const volume = (key: string, label: string, dir: 'max' | 'min', fmt: Fmt, run: RecordDef['run'], extra: Partial<RecordDef> = {}): RecordDef =>
  ({ key, section: 'volume', label, fmt, dir, run, ...extra });

// Records about dial-in read the unscored brews (RecordsCtx.unscored), like the dial-in findings.
const dial = (mk: typeof taste, ...a: Parameters<typeof taste>): RecordDef => ({ ...mk(...a), dialIn: true });

const dayMean = (c: RecCtx) => perDay(c, (bs) => {
  const r = bs.filter((b) => countsForRating(b, c.ratings)).map((b) => b.rating!);
  return r.length >= 3 ? { value: mean(r), detail: plural(r.length, 'rated brew') } : null;
});

const bestBag = (c: RecCtx) =>
  perBag(c, BAG_MIN_BREWS, (s) => ({ value: s.mean!, detail: plural(s.rated.length, 'rated brew') }));

// Pour-over floors: a 1:6.7 "ratio" or a 30 s "brew" is a typo or a different drink.
export const FLOORS: Partial<Record<BrewerType, { ratio: number; seconds: number }>> = { pourover: { ratio: 12, seconds: 60 }, espresso: { ratio: 1, seconds: 5 } };

const sec = (section: Section, base: Partial<RecordDef> = {}) =>
  (key: string, label: string, dir: 'max' | 'min', fmt: Fmt, run: RecordDef['run'], extra: Partial<RecordDef> = {}): RecordDef =>
    ({ key, section, label, fmt, dir, run, ...base, ...extra });
const fresh = sec('freshness'), money = sec('money'), extreme = sec('extremes'), gentle = sec('gentle', { rating: true });

// Bags with brews in the window, by first → last brew day (inclusive); `finished` keeps archived bags only.
const lifeSpans = (c: RecCtx, finished: boolean): Candidate[] =>
  [...statsOf(c).values()].flatMap((s) => {
    const bag = bagById(c.bags, s.coffeeId);
    return bag?.firstBrew && bag.lastBrew && (!finished || isFinished(bag))
      ? [{ value: daysBetween(bag.firstBrew, bag.lastBrew) + 1, detail: 'First to last brew', holder: bagHolder(c.bags, s.coffeeId, bag.lastBrew) }] : [];
  });
const restPick = (c: RecCtx): Candidate[] =>
  held(c).filter((b) => b.restDays !== null && b.restDays >= 0)
    .map((b) => ({ value: b.restDays!, ...brewDetail(b, b.rating !== null ? `Rated: ${b.rating}` : null), holder: holderOf(c, b) }));
const bagPpg = (c: RecCtx): Candidate[] =>
  c.bags.flatMap((b) => b.purchaseDate && b.cost && b.cost > 0 && b.amountG && b.amountG > 0
    ? [{ value: b.cost / b.amountG, detail: `${usd(b.cost)} for ${g(b.amountG)}`, holder: bagHolder(c.bags, b.id, b.purchaseDate) }] : []);
// Cost per brew = dose × the bag's price per gram.
const cups = (c: RecCtx): Candidate[] => memo(c, 'cups', () =>
  held(c).filter((b) => b.costPerBrew !== null).map((b) => {
    const bag = bagById(c.bags, b.coffeeId);
    const ppg = bag?.cost && bag.amountG ? `${usd(bag.cost / bag.amountG)}/g` : null;
    return { value: b.costPerBrew!, ...brewDetail(b, ppg && b.dose ? `${g(b.dose)} at ${ppg}` : null), holder: holderOf(c, b) };
  }));
// Value score: mean rating ÷ $ per 100 g (the Records pick and the Spend tab's Best value share it).
export const valueScore = (mean: number, ppg: number): number => mean / (ppg * 100);
// Mean rating ÷ $ per 100 g, for bags with ≥4 counted rated brews and a known price.
const value = (c: RecCtx): Candidate[] =>
  perBag(c, BAG_MIN_BREWS, (s, id) => {
    const bag = bagById(c.bags, id);
    if (!bag?.cost || bag.cost <= 0 || !bag.amountG || bag.amountG <= 0) return null;
    const p = bag.cost / bag.amountG;
    return { value: valueScore(s.mean!, p), mean: s.mean!, ppg: p, detail: `${s.mean!.toFixed(2)} at ${usd(p)}/g` };
  });
const spent = (bs: BagFact[]) => bs.reduce((s, b) => s + (b.cost ?? 0), 0);
const roasters = (c: RecCtx, f: (bs: BagFact[]) => number, detail: (bs: BagFact[]) => string): Candidate[] =>
  [...groupBy(c.bags.filter((b) => b.purchaseDate), (b) => b.roaster)].map(([r, bs]) => ({
    value: f(bs), detail: detail(bs), holder: { label: r as string, date: bs.map((b) => b.purchaseDate!).sort().pop()! }
  }));
const brewMetric = (c: RecCtx, get: (b: BrewFact) => number | null, ok: (b: BrewFact, v: number) => boolean = () => true,
  detail?: (b: BrewFact) => string | null): Candidate[] =>
  heldOrNamed(c).flatMap((b) => {
    const v = get(b);
    return v !== null && v > 0 && ok(b, v) ? [{ value: v, ...brewDetail(b, detail?.(b)), holder: holderOf(c, b) }] : [];
  });
// A ratio's inputs: dose to water.
const ratioIn = (b: BrewFact) => (b.dose && b.waterG && !shotSummary(b) ?`${g(b.dose)} to ${g(b.waterG)}` : null);
// Rated board groups with ≥3 bags, lowest adjusted rating, vs your average (the board's bag means, weighted by
// bagWeight: what the adjustment shrinks toward); shown as the group's raw mean vs it (spec: Eymen −2.51). The
// group's latest brew is its date.
// A holder's link to its board row's place: Leaderboards under the rank, Lowest first for the least ones.
const boardHref = (board: Board, rank: 'rating' | 'grams', low = false) =>
  `${R.stats}?tab=leaderboards&rank=${rank}${low ? `&low=${board}` : ''}&chart=leaderboard-${board}#leaderboard-${board}`;
const boardOf = (c: RecCtx, b: Board, rank: 'rating' | 'grams', avg: Avg, like = true) =>
  memo(c, `lb|${b}|${rank}|${avg}|${like}`, () => leaderboard(c.brews, c.bags, { start: null, end: c.today }, b, rank, c.ratings, avg, like));
const lastDate = (b: Board, c: RecCtx, key: string) =>
  memo(c, `last|${b}`, () => {
    const m = new Map<string | null, string>();
    for (const x of boardBrews(b, c.brews)) {
      const k = BREW_KEY[b](x);
      if (x.localDate > (m.get(k) ?? '')) m.set(k, x.localDate);
    }
    return m;
  }).get(key)!;
// `by`: the Score the groups rank by. The favorite/least variety and producer records pass `min3` (the raw mean with small
// groups left out): exactly the linked board's default order, so a holder is that board's first row (or Lowest first's).
const least = (board: Board, href?: string, by: Avg = 'adjusted') => (c: RecCtx): Candidate[] => {
  const lb = (avg: Avg) => boardOf(c, board, 'rating', avg);
  const raw = lb('raw'), key = BREW_KEY[board];
  // ratedGroups' `overall`: every keyed bag in one group.
  const avg = ratedGroups(c.brews.filter((b) => b.localDate <= c.today), (b) => (key(b) === null ? null : ''), c.ratings, 'raw')[0]?.mean ?? NaN;
  const rawMean = new Map(raw.map((r) => [r.key, r.value]));
  const rows = lb(by).filter((r) => !r.sample!.small);
  // One group is the average itself: nothing to be lowest against.
  return rows.length < 2 ? [] : rows
    .map((r) => ({
      value: r.value - avg, mean: rawMean.get(r.key)! - avg,
      holder: {
        label: r.label, ...((href ?? r.href) ? { href: href ?? r.href } : {}), date: lastDate(board, c, r.key)
      }
    }));
};
// Grind speed bands (score vs the grinder's average, bag-mean value, solid bands only); one row is the average itself. Holder date = the band's latest brew.
const speeds = (c: RecCtx): Candidate[] => memo(c, 'speeds', () => {
  const rows = c.brews.filter((b) => countsForRating(b, c.ratings) && b.rating! > 0);
  const band = labFn('rpm');
  const solid = speedTab(rows, () => null).speeds.filter((s) => s.solid && s.delta !== null);
  return solid.length < 2 ? [] : solid.map((s) => ({
    value: s.delta!, mean: s.delta!,
    holder: { label: s.label, href: `${R.stats}?tab=gear#gear-speeds`, date: rows.filter((b) => band(b)?.label === s.label).map((b) => b.localDate).sort().pop()! }
  }));
});
// Most or fewest grams brewed per board group (groups with ≥ minBags bags); a lone group decides nothing.
const byGrams = (board: Board, minBags: 1 | 2, href: string) => (c: RecCtx): Candidate[] => {
  const rows = boardOf(c, board, 'grams', 'raw', false).filter((r) => r.bags >= minBags);
  return rows.length < 2 ? [] : rows.map((r) => ({
    value: r.value, detail: plural(r.bags, 'bag'), holder: { label: r.label, href, date: lastDate(board, c, r.key) }
  }));
};

// The brew filters (dripper, water, dose) don't narrow these: they read bags, or the brews of whole bags.
export const WHOLE_RECORDS: ReadonlySet<string> = new Set([
  'fastestFinish', 'lifetime', 'waitToOpen', 'oldestWaiting', 'priciestBag', 'cheapestBag', 'buyingMonth', 'roasterBags', 'roasterSpend'
]);

export const RECORDS: RecordDef[] = [
  taste('bestBag', 'Best bag', 'max', 'rating', bestBag),
  // Already takes each bag's best half, so it reads every brew and ignores the Brews switch (no double discount).
  dial(taste, 'bestBagDialed', 'Best bag, dialed in', 'max', 'rating', (c) =>
    perBag(c, BAG_MIN_BREWS, (s) => ({ value: dialed(s.rated), detail: `Best ${Math.ceil(s.rated.length / 2)} of ${s.rated.length} brews` }))),
  dial(taste, 'dialJump', 'Biggest dial-in jump', 'max', 'rating', (c) => perBag(c, 2, (s) => {
    let best: Omit<Candidate, 'holder'> | null = null;
    for (let i = 1; i < s.rated.length; i++) {
      const d = s.rated[i] - s.rated[i - 1];
      if (s.pos[i] === s.pos[i - 1] + 1 && d > 0 && (!best || d > best.value)) best = { value: d, detail: `${s.rated[i - 1]} → ${s.rated[i]}` };
    }
    return best;
  })),
  dial(taste, 'climb', 'Biggest rating climb', 'max', 'rating', (c) => perBag(c, 2, (s) => {
    const top = Math.max(...s.rated);
    return s.pos[0] === 1 && top > s.rated[0] ? { value: top - s.rated[0], detail: `First ${s.rated[0]} → Best ${top} (brew ${s.pos[s.rated.indexOf(top)]} of ${s.of})` } : null;
  })),
  dial(taste, 'holeInOne', 'Best on first brew', 'max', 'count', (c) => {
    const firsts = perBag(c, BAG_MIN_BREWS, (s) => (s.pos[0] === 1 && s.rated[0] === Math.max(...s.rated) ? { value: s.rated[0] } : null));
    const top = pick(firsts, 'max');
    return top ? [{ value: firsts.length, detail: `Of ${perBag(c, BAG_MIN_BREWS, () => ({ value: 0 })).length} bags with 4+ ratings`, holder: top.holder }] : [];
  }),
  taste('consistent', 'Most consistent bag', 'min', 'sd', (c) =>
    perBag(c, 5, (s) => ({ value: s.sd!, detail: `${s.rated.length} brews at ${s.mean!.toFixed(2)}` }))),
  taste('bestDay', 'Best day', 'max', 'rating', dayMean),
  taste('mostTens', 'Most perfect ratings', 'max', 'count', (c) => tens(c)),
  taste('favoriteVariety', 'Favorite variety', 'max', 'delta', least('varieties', boardHref('varieties', 'rating'), 'min3')),
  taste('favoriteSpeed', 'Favorite grind speed', 'max', 'delta', speeds),
  taste('leastSpeed', 'Least favorite grind speed', 'min', 'delta', speeds),
  taste('favoriteProducer', 'Favorite producer', 'max', 'delta', least('producers', boardHref('producers', 'rating'), 'min3')),

  volume('mostBrewedBag', 'Most-brewed bag', 'max', 'count', (c) => bagCount(c, (s) => s.brews.length)),
  volume('mostGramsBag', 'Most brewed from one bag', 'max', 'grams', (c) => bagCount(c, (s) => s.grams)),
  volume('marathon', 'Most brews of one bag in a day', 'max', 'count', (c) =>
    [...groupBy(c.brews, (b) => (b.coffeeId === null ? null : `${b.coffeeId}|${b.localDate}`)).values()]
      .map((bs) => ({ value: bs.length, holder: bagHolder(c.bags, bs[0].coffeeId, bs[0].localDate) })), { perDay: true }),
  volume('bagsInDay', 'Most bags brewed in one day', 'max', 'count', (c) =>
    perDay(c, (bs) => {
      const v = distinct(bs.map((b) => (b.coffeeId === null ? null : String(b.coffeeId))));
      return v > 0 ? { value: v } : null;
    }), { perDay: true }),
  volume('brews24h', 'Most brews in 24 hours', 'max', 'count', (c) => rolling(c, (w) => w.length), { perDay: true }),
  volume('grams24h', 'Most grams in 24 hours', 'max', 'grams', (c) => rolling(c, (w) => w.reduce((s, b) => s + (b.dose && b.dose > 0 ? b.dose : 0), 0)), { perDay: true }),
  volume('gearTour', 'Most brewers used for one bag', 'max', 'count', (c) =>
    [...statsOf(c).values()].map((s) => ({
      value: distinct(s.brews.map((b) => b.brewer)),
      detail: [plural(distinct(s.brews.map((b) => b.dripper)), brewerListLabel(s.brews.filter((b) => b.dripper).map((b) => b.brewerType)).toLowerCase()), plural(distinct(s.brews.map((b) => b.water)), 'water')]
        .filter((x) => !x.startsWith('0 ')).join(' · '),
      holder: bagHolder(c.bags, s.coffeeId, s.last)
    })).filter((x) => x.value > 0)), // 0: no brewer known (gear hidden)
  volume('mostVariety', 'Most-brewed variety', 'max', 'grams', byGrams('varieties', 1, boardHref('varieties', 'grams'))),
  volume('mostProducer', 'Most-brewed producer', 'max', 'grams', byGrams('producers', 1, boardHref('producers', 'grams'))),

  fresh('fastestFinish', 'Fastest finish', 'min', 'days', (c) => lifeSpans(c, true)),
  fresh('drinkRate', 'Fastest drinking rate', 'max', 'gpd', (c) =>
    [...statsOf(c).values()].flatMap((s) => {
      const d = distinct(s.brews.map((b) => b.localDate));
      const days = daysBetween(s.first, s.last) + 1;
      return d >= 2 || s.grams >= 100
        ? [{ value: s.grams / days, detail: `${g(s.grams)} over ${plural(days, 'day')}`, holder: bagHolder(c.bags, s.coffeeId, s.last) }] : [];
    })),
  fresh('lifetime', 'Longest bag lifetime', 'max', 'days', (c) => lifeSpans(c, false)),
  fresh('waitToOpen', 'Longest wait to open', 'max', 'days', (c) =>
    // Rest days at the first brew are already net of freezer time.
    [...statsOf(c).values()].flatMap((s) => {
      const bag = bagById(c.bags, s.coffeeId), rest = s.brews[0].restDays;
      return bag?.purchaseDate && bag.firstBrew === s.first && rest !== null && rest >= 0
        ? [{ value: rest, holder: bagHolder(c.bags, s.coffeeId, s.first) }] : [];
    })),
  fresh('oldestBrewed', 'Most days off roast', 'max', 'days', (c) => restPick(c)),
  fresh('freshestBrew', 'Fewest days off roast', 'min', 'days', (c) => restPick(c)),
  fresh('oldestWaiting', 'Oldest bag waiting', 'max', 'days', (c) =>
    c.bags.flatMap((b) => {
      const d = b.status === 'backlog' && b.firstBrew === null && b.purchaseDate
        ? restDays(b.purchaseDate, b.frozenStart ?? null, b.frozenEnd ?? null, c.today) : null;
      return d === null ? [] : [{ value: d, detail: 'Unopened since bought', holder: bagHolder(c.bags, b.id, b.purchaseDate!) }];
    }), { scope: 'now' }),

  money('priciestBag', 'Priciest bag per gram', 'max', 'ppg', (c) => bagPpg(c), { bought: true }),
  money('cheapestBag', 'Cheapest bag per gram', 'min', 'ppg', (c) => bagPpg(c), { bought: true }),
  money('priciestCup', 'Priciest cup', 'max', 'money', (c) => cups(c)),
  money('cheapestCup', 'Cheapest cup', 'min', 'money', (c) => cups(c)),
  money('bestValue', 'Best value for money', 'max', 'value', (c) => value(c), { rating: true }),
  money('buyingMonth', 'Biggest buying month', 'max', 'count', (c) =>
    [...groupBy(c.bags, (b) => b.purchaseDate?.slice(0, 7) ?? null)].map(([m, bs]) => ({
      value: bs.length, detail: `${usd(spent(bs))} spent`, holder: { label: m as string, date: `${m}-01` }
    })), { scope: 'alltime' }),
  money('roasterBags', 'Most bags from one roaster', 'max', 'count', (c) => roasters(c, (bs) => bs.length, (bs) => `${usd(spent(bs))} spent`), { bought: true }),
  money('roasterSpend', 'Most spent at one roaster', 'max', 'money', (c) => roasters(c, spent, (bs) => `${plural(bs.length, 'bag')} bought`), { bought: true }),

  extreme('doseHeavy', 'Heaviest dose', 'max', 'grams', (c) => brewMetric(c, (b) => b.dose)),
  extreme('doseLight', 'Lightest dose', 'min', 'grams', (c) => brewMetric(c, (b) => b.dose)),
  extreme('ratioLong', 'Longest ratio', 'max', 'ratio', (c) => brewMetric(c, (b) => b.ratio, (b, v) => v >= (FLOORS[b.brewerType]?.ratio ?? 0), ratioIn)),
  extreme('ratioShort', 'Shortest ratio', 'min', 'ratio', (c) => brewMetric(c, (b) => b.ratio, (b, v) => v >= (FLOORS[b.brewerType]?.ratio ?? 0), ratioIn)),
  extreme('bloomLong', 'Longest bloom', 'max', 'seconds', (c) => brewMetric(c, (b) => b.bloomSeconds)),
  extreme('bloomShort', 'Shortest bloom', 'min', 'seconds', (c) => brewMetric(c, (b) => b.bloomSeconds)),
  extreme('brewTimeLong', 'Longest brew', 'max', 'seconds', (c) => brewMetric(c, (b) => b.brewTimeSeconds, (b, v) => v >= (FLOORS[b.brewerType]?.seconds ?? 0))),
  extreme('brewTimeShort', 'Shortest brew', 'min', 'seconds', (c) => brewMetric(c, (b) => b.brewTimeSeconds, (b, v) => v >= (FLOORS[b.brewerType]?.seconds ?? 0))),
  extreme('waterMost', 'Most water in one brew', 'max', 'ml', (c) => brewMetric(c, (b) => b.volumeG ?? null)),
  extreme('earlyBird', 'Early bird', 'min', 'clock', (c) => clock(c, () => true)),
  extreme('nightOwl', 'Night owl', 'max', 'clock', (c) => clock(c, () => true)),

  gentle('lowestBag', 'Lowest-rated bag', 'min', 'rating', bestBag),
  dial(gentle, 'biggestDip', 'Biggest rating drop', 'max', 'rating', (c) => perBag(c, 2, (s) => {
    let best: Omit<Candidate, 'holder'> | null = null;
    for (let i = 1; i < s.rated.length; i++) {
      const d = s.rated[i - 1] - s.rated[i];
      if (s.pos[i] === s.pos[i - 1] + 1 && d > 0 && (!best || d > best.value)) best = { value: d, detail: `${s.rated[i - 1]} → ${s.rated[i]}` };
    }
    return best;
  })),
  gentle('wildest', 'Least consistent bag', 'max', 'sd', (c) =>
    perBag(c, 5, (s) => ({ value: s.sd!, detail: `Ratings ranged ${rangeOf(s.rated)} over ${s.rated.length} brews` }))),
  dial(gentle, 'slowestPeak', 'Slowest to peak', 'max', 'count', (c) => perBag(c, 5, (s) => {
    const i = s.rated.indexOf(Math.max(...s.rated));
    return { value: s.pos[i], detail: `Best brew was #${s.pos[i]} of ${s.of}` };
  })),
  gentle('leastRoaster', 'Lowest-rated roaster', 'min', 'delta', least('roasters')),
  gentle('leastOrigin', 'Lowest-rated origin', 'min', 'delta', least('origins')),
  gentle('leastProcess', 'Lowest-rated process', 'min', 'delta', least('process')),
  gentle('leastRoast', 'Lowest-rated roast', 'min', 'delta', least('roast')),
  gentle('leastVariety', 'Lowest-rated variety', 'min', 'delta', least('varieties', boardHref('varieties', 'rating', true), 'min3')),
  gentle('leastProducer', 'Lowest-rated producer', 'min', 'delta', least('producers', boardHref('producers', 'rating', true), 'min3')),
  gentle('leastBrewedVariety', 'Least-brewed variety', 'min', 'grams', byGrams('varieties', 2, boardHref('varieties', 'grams', true)), { rating: undefined }),
  gentle('leastBrewedProducer', 'Least-brewed producer', 'min', 'grams', byGrams('producers', 2, boardHref('producers', 'grams', true)), { rating: undefined }),
  gentle('toughValue', 'Least value for money', 'min', 'value', (c) => value(c)),
  gentle('toughDay', 'Lowest-rated day', 'min', 'rating', dayMean)
];

// Grind extremes are generated per grinder and burr set (grindOf), a grinder's sets together. Value = grindValue (orders like the setting and stays
// comparable between windows); detail = the text.
const grindDefs = (brews: readonly BrewFact[]): RecordDef[] =>
  [...groupBy(brews.filter((b) => grindOf(b)), (b) => b.grinder).values()].flatMap((g) => [...new Set(g.map((b) => grindOf(b)!))]).flatMap((name) => {
    const run = (c: RecCtx): Candidate[] => heldOrNamed(c).flatMap((b) => {
      const v = grindOf(b) === name ? grindValue(b.grind) : null;
      return v !== null ? [{ value: v, ...brewDetail(b, b.grind), holder: holderOf(c, b) }] : [];
    });
    return [extreme(`grindFine:${name}`, `Finest grind · ${name}`, 'min', 'grind', run), extreme(`grindCoarse:${name}`, `Coarsest grind · ${name}`, 'max', 'grind', run)];
  });

export interface RecordsCtx {
  noCost?: boolean; // "Hide costs in stats": the Money section is left out
  period: Period; prev: Period | null; ratings: Ratings; size: number; today: string;
  group?: BrewGroup; // the Brew group switch: the brew extremes read this group's brews when the period holds 2+ (default: the one with most brews)
  whole?: readonly BrewFact[]; // the brews before the brew filters, for WHOLE_RECORDS; defaults to the brews given
  unscored?: readonly BrewFact[]; // every rating (before Once dialed); defaults to the brews given
  wholeUnscored?: readonly BrewFact[]; // unscored, before the brew filters: dial-in records' true brew positions; defaults to `unscored`
}

const SPLIT = /^(dose|ratio|bloom|brewTime)(Heavy|Light|Long|Short)$/; // the extremes that split by brew group
const SECTIONS: Section[] = ['taste', 'volume', 'freshness', 'money', 'extremes', 'gentle'];
const bagsIn = (bags: readonly BagFact[], w: Period | null) => (w ? bags.filter((b) => b.purchaseDate && inPeriod(b.purchaseDate, w)) : []);

export function recordsTab(allBrews: readonly BrewFact[], allBags: readonly BagFact[], c: RecordsCtx): RecordsTab {
  const all: Period = { start: null, end: c.today };
  const brews = allBrews, raw = c.unscored ?? allBrews, bags = allBags;
  const ctxs = new Map<string, RecCtx>();
  const ctx = (w: Period | null, def?: RecordDef): RecCtx => {
    const id = `${w ? `${w.start}..${w.end}` : 'n'}|${def?.dialIn ? 'd' : def && WHOLE_RECORDS.has(def.key) ? 'w' : 'b'}${def?.bought ? 'm' : ''}`;
    return ctxs.get(id) ?? ctxs.set(id, makeCtx(w, def)).get(id)!;
  };
  const makeCtx = (w: Period | null, def?: RecordDef): RecCtx => {
    const inWin = (b: BrewFact) => inPeriod(b.localDate, w!);
    return {
      brews: w ? (def?.dialIn ? raw : def && WHOLE_RECORDS.has(def.key) ? c.whole ?? brews : brews).filter(inWin) : [],
      bags: def?.bought ? bagsIn(bags, w) : bags, ratings: c.ratings, today: c.today,
      ...(w && def?.dialIn && c.wholeUnscored ? { real: realPositions(c.wholeUnscored.filter(inWin), c.ratings) } : {})
    };
  };
  // Taste ties go to the holder whose roaster you rate higher (its mean over the record's brews), then a–z.
  // Bag holders carry their roaster as sub; day holders have none and fall through to a–z.
  const tasteTie = (x: RecCtx) => {
    const m = memo(x, 'tasteRoasters', () => new Map(boardOf(x, 'roasters', 'rating', 'raw').map((r) => [r.key, r.value])));
    const r = (h: Holder) => (h.sub ? m.get(h.sub) : undefined) ?? -Infinity;
    return (a: Holder, b: Holder) => r(b) - r(a) || a.label.localeCompare(b.label, undefined, { sensitivity: 'base' });
  };
  const tiles: RecordTile[] = [];
  // Brew extremes end with these three, after the per-grinder grind tiles.
  const LAST = ['waterMost', 'earlyBird', 'nightOwl'];
  // With 2+ brew groups in the period the dose, ratio, bloom, brew time and grind extremes read the picked group only (a 1:2 shot is not the longest
  // ratio of a 1:16 pour-over); the ever and compare picks read the same group's brews.
  const groups = groupsOf(brews.filter((b) => inPeriod(b.localDate, c.period))); // the brews in view: one group there, one pooled set
  const group = c.group && groups.includes(c.group) ? c.group : groups[0];
  const splitDef = (d: RecordDef): RecordDef =>
    groups.length < 2 || !(SPLIT.test(d.key) || /^grind(Fine|Coarse):/.test(d.key)) ? d : { ...d, group, run: (x: RecCtx) => d.run(memo(x, `group|${group}`, () => ({ ...x, brews: x.brews.filter((b) => b.group === group) }))) };
  for (const def of [...RECORDS.filter((d) => !LAST.includes(d.key)), ...grindDefs(brews), ...LAST.map((k) => RECORDS.find((d) => d.key === k)!)].map(splitDef)) {
    const p = (w: Period | null) => {
      if (!w) return null;
      const x = ctx(w, def);
      return pick(def.run(x), def.dir, def.section === 'taste' && def.rating ? tasteTie(x) : undefined);
    };
    if (c.noCost && def.section === 'money') continue;
    const cur = p(def.scope ? all : c.period);
    if (!cur) continue;
    const ever = def.scope ? null : p(all);
    const was = def.scope ? null : p(c.prev);
    const split = (x: RecordPick | null) => (x && def.perDay && c.size > 1 ? { ...x, value: x.value / c.size } : x);
    const same = ever && Math.abs(ever.value - cur.value) < 1e-9 && ever.holder.label === cur.holder.label && ever.holder.date === cur.holder.date;
    tiles.push({
      key: def.key, ...(def.group ? { group: def.group } : {}), section: def.section, label: def.label, fmt: def.fmt, rating: !!def.rating, dialIn: !!def.dialIn, perDay: !!def.perDay,
      ...(def.scope ? { scope: def.scope } : {}), whole: WHOLE_RECORDS.has(def.key), ...split(cur)!, allTime: same ? null : split(ever), was: split(was)
    });
  }
  const inP = ctx(c.period);
  const rated = heldOrNamed(inP).filter((b) => b.rating !== null && countsForRating(b, c.ratings));
  const likes = likeGaps(rated.filter((b) => b.coffeeId !== null && b.rating! > 0), false, twinKeys(bags), bagSizes(held(inP), c.ratings));
  // Only what the like line renders goes to the client.
  const likeLine = (l: Like | undefined) => l && { gap: l.gap, label: l.label };
  const top = [...rated].sort((a, b) => b.rating! - a.rating! || a.localDate.localeCompare(b.localDate));
  const row = (b: BrewFact) => ({ holder: brewHolder(inP.bags, b), brewer: b.brewer, roaster: b.roaster ?? null });
  return {
    sections: SECTIONS.map((key) => ({ key, tiles: tiles.filter((t) => t.section === key) })).filter((s) => s.tiles.length),
    topBrews: !enoughRated(rated.length) ? [] : top.slice(0, 50).map((b) => ({ rating: b.rating!, ...row(b) })),
    // Bags past the one-bag small-sample rule (Best bag's rule), best mean first.
    topCoffees: [...statsOf(inP).values()].filter((s) => s.rated.length > 0 && !single(s.size).small)
      .map((s) => ({ like: likeLine(likes.get(s.coffeeId)), mean: s.mean!, brews: s.rated.length, holder: bagHolder(inP.bags, s.coffeeId, lastRatedDate(s, c.ratings)) }))
      .sort((a, b) => b.mean - a.mean || a.holder.date.localeCompare(b.holder.date)).slice(0, 50),
    perfectTens: tens(inP).sort((a, b) => b.value - a.value || a.holder.date.localeCompare(b.holder.date))
      .map((x) => ({ holder: x.holder, count: x.value })),
    coversAll: !brews.length ||
      ((!c.period.start || c.period.start <= brews[0].localDate) && c.period.end >= brews[brews.length - 1].localDate)
  };
}
