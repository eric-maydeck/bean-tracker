import type { DatabaseSync } from 'node:sqlite';
import { deltaInk } from '#lib/components/deltaColor.ts';
import { formatGrams } from '#lib/grams.ts';
import { usd } from '#lib/money.ts';
import { averageText, RATING_MAX } from '#lib/rating.ts';
import { mmss } from '#lib/recipes.ts';
import { BREWER_LABEL, brewerKindLabel, brewerListLabel } from '#lib/insightsUrl.ts';
import { r1, shotSummary } from '#lib/shotSummary.ts';
import { coffeeRatings } from '../coffeeRating.ts';
import { expandFlow, expandPressure } from '../bcFlow';
import { afterPeak, shotSeries, type ShotSeries } from '../shotCurve';
import { burrsOf, type BagFact, type BrewFact } from './facts';
import { mean } from './stats';

// The part of TipBody's Tip these use (server modules don't import .svelte files); assignable to it.
type TipRow = [string, string] | [string, string, string];
export type Tip = { wide?: boolean; title: string; groups?: { title: string; rows: TipRow[] }[]; chart?: ShotSeries; note?: string };

// What Recent's rating tips need beyond the facts: text the facts don't carry, read for the shown rows only.
export type RecentExtra = {
  brews: Map<number, { notes?: string; recipe?: string; chart?: ShotSeries }>;
  bags: Map<number, { farm?: string; notes?: string }>;
};
// `all`: every brew (the tips compare within a coffee whatever the page filters); `dialIn`: dialInIds; `day`: the account's date format;
// `brewMax`: the brew scale gaps show on (the coffee page's; Stats leaves it on 10, #343).
export type RecentCtx = {
  all?: readonly BrewFact[]; dialIn?: ReadonlySet<number>; day?: (iso: string) => string; brewMax?: number;
  extra?: (brewIds: number[], bagIds: number[]) => RecentExtra;
};

// `comments`: the viewer may see coffee comments (canSeeComments); without it no bag has notes.
export function recentExtra(db: DatabaseSync, brewIds: number[], bagIds: number[], comments: boolean): RecentExtra {
  const marks = (ids: number[]) => ids.map(() => '?').join(',');
  const out: RecentExtra = { brews: new Map(), bags: new Map() };
  if (brewIds.length)
    // Only a shot has curve facts (pourReadings.ts), so a flow joins for espresso and soup brews alone.
    for (const r of db.prepare(
      `SELECT b.id, b.notes, rec.name recipe, x.how, f.weights, f.pressure FROM beanconqueror_brews b
       LEFT JOIN brew_recipe_matches x ON x.brew_id = b.id LEFT JOIN recipes rec ON rec.id = x.recipe_id
       LEFT JOIN brew_pour_readings pr ON pr.bc_uuid = b.bc_uuid AND pr.curve IS NOT NULL
       LEFT JOIN beanconqueror_brew_flows f ON f.bc_uuid = pr.bc_uuid WHERE b.id IN (${marks(brewIds)})`
    ).all(...brewIds) as { id: number; notes: string | null; recipe: string | null; how: string | null; weights: string | null; pressure: string | null }[])
      out.brews.set(r.id, { notes: r.notes?.trim() || undefined, recipe: r.recipe ? r.recipe + (r.how === 'modified' ? ' (modified)' : '') : undefined, chart: chartOf(r.weights, r.pressure) });
  if (bagIds.length) {
    const ratings = comments ? coffeeRatings(db, bagIds) : null;
    for (const r of db.prepare(`SELECT id, farm FROM coffees WHERE id IN (${marks(bagIds)})`).all(...bagIds) as { id: number; farm: string | null }[])
      out.bags.set(r.id, { farm: r.farm?.trim() || undefined, notes: ratings?.get(r.id)?.comment?.value });
  }
  return out;
}

function chartOf(weights: string | null, pressure: string | null): ShotSeries | undefined {
  if (!weights) return undefined;
  try {
    return shotSeries(expandFlow({ v: 1, stepMs: 50, w: JSON.parse(weights) }).g, pressure ? expandPressure(JSON.parse(pressure)) : null);
  } catch {
    return undefined; // an unreadable curve only loses the chart
  }
}

// The curve facts as tip rows (#190); a soup's low-pressure start is a soak.
function curveRows(b: BrewFact): (TipRow | null)[] {
  const c = b.group === 'filter' ? null : b.curve;
  if (!c) return [];
  const n = (x: number) => `${+x.toFixed(1)}`;
  return [
    c.peakBar !== null ? ['Peak pressure', `${n(c.peakBar)} bar`] : null,
    row('After the peak', afterPeak(c)),
    c.preS !== null && c.preBar !== null ? [b.group === 'soup' ? 'Soak' : 'Pre-infusion', `${Math.round(c.preS)}s at ${n(c.preBar)} bar`] : null,
    c.avgFlow !== null ? ['Average flow', `${n(c.avgFlow)}g/s`] : null
  ];
}

const NOTE_MAX = 200;
export const cutNote = (s: string): string => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > NOTE_MAX ? `${t.slice(0, NOTE_MAX).trimEnd()}…` : t;
};
const g1 = (n: number) => `${+n.toFixed(1)}g`;
const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
const ord = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
// Rows from [label, value] pairs, skipping the unknown ones.
const rows = (xs: (TipRow | false | null | undefined | '')[]): TipRow[] => xs.filter((x): x is TipRow => !!x);
// Titled row groups, leaving out one with no known rows.
const groups = (...gs: [string, (TipRow | null)[]][]) => gs.map(([title, r]) => ({ title, rows: rows(r) })).filter((g) => g.rows.length);
const row = (l: string, v: string | number | null | undefined): TipRow | null => (v === null || v === undefined || v === '' ? null : [l, String(v)]);
const rated = (b: BrewFact) => b.rating !== null && b.rating > 0;

export function brewTip(b: BrewFact, name: string | null, bag: BagFact | undefined, ctx: RecentCtx, x: { notes?: string; recipe?: string; chart?: ShotSeries } | undefined): Tip {
  const day = ctx.day ?? ((d: string) => d);
  const same = b.coffeeId === null ? [] : (ctx.all ?? []).filter((o) => o.coffeeId === b.coffeeId);
  const prev = same.filter((o) => rated(o) && o.localTime < b.localTime).at(-1);
  const delta = rated(b) && prev ? b.rating! - prev.rating! : null;
  const ratedAll = same.filter(rated);
  const place = rated(b) ? 1 + ratedAll.filter((o) => o.rating! > b.rating!).length : 0;
  const shot = shotSummary(b);
  const recipe: (TipRow | null)[] = shot ? [['Shot', shot]] : [
    b.dose ? ['Coffee dose', g1(b.dose)] : null,
    b.waterG ? ['Water', g1(b.waterG)] : null,
    b.ratio ? ['Ratio', `1:${r1(b.ratio)}`] : null
  ];
  return {
    wide: true,
    title: name ?? 'No coffee linked',
    groups: groups(
      ['Coffee', [
        !bag && b.bqBean ? ['Coffees page', 'Not linked'] : null,
        row('Roaster', b.roaster ?? bag?.roaster ?? b.bqBean?.roaster),
        row('Roast date', bag?.purchaseDate && day(bag.purchaseDate)),
        b.restDays !== null && b.restDays >= 0 ? ['Age off roast', days(b.restDays)] : null
      ]],
      ['Gear', [
        row('Grinder', b.grinder),
        row('Burrs', burrsOf(b)),
        row('Grind setting', b.grind),
        b.rpm ? ['Grinder RPM', `${Math.round(b.rpm)}`] : null,
        row(brewerKindLabel(b.brewerType), b.dripper),
        b.dripper ? ['Brew type', BREWER_LABEL[b.brewerType]] : null,
        row('Filter', b.filter)
      ]],
      ['Recipe', [
        row('Recipe', x?.recipe),
        ...recipe,
        b.tempC !== null ? ['Water temp', `${+b.tempC.toFixed(1)}°C`] : null,
        b.brewTimeSeconds ? ['Brew time', mmss(b.brewTimeSeconds)] : null
      ]],
      ['Rating', [
        b.brewIndex && same.length ? ['Brew', `${b.brewIndex} of ${same.length}`] : null,
        place && ratedAll.length > 1 ? ['Rank', place === 1 ? `Best of ${ratedAll.length}` : `${ord(place)} best of ${ratedAll.length}`] : null,
        delta !== null ? ['Since previous brew', `${delta > 0 ? '+' : delta < 0 ? '−' : ''}${averageText(Math.abs(delta), ctx.brewMax ?? RATING_MAX)}`, deltaInk(delta)] : null
      ]],
      ['Curve', curveRows(b)] // last: the chart goes under it (TipBody)
    ),
    chart: b.group === 'filter' ? undefined : x?.chart,
    note: x?.notes ? cutNote(x.notes) : undefined
  };
}

export function bagTip(g: BagFact, ctx: RecentCtx, x: { farm?: string; notes?: string } | undefined): Tip {
  const day = ctx.day ?? ((d: string) => d);
  const mine = (ctx.all ?? []).filter((o) => o.coffeeId === g.id);
  const rs = mine.filter(rated);
  const best = rs.reduce<BrewFact | null>((m, o) => (!m || o.rating! > m.rating! ? o : m), null);
  const dialed = rs.filter((o) => !ctx.dialIn?.has(o.id));
  const consumed = mine.reduce((s, o) => s + (o.dose ?? 0), 0);
  const rest = (o: BrewFact | undefined) => (o?.restDays != null && o.restDays >= 0 ? days(o.restDays) : null);
  const drippers = [...new Set(mine.flatMap((o) => o.dripper ?? []))];
  const brewerWord = brewerListLabel(mine.filter((o) => o.dripper).map((o) => o.brewerType));
  return {
    wide: true,
    title: g.name,
    groups: groups(
      ['Coffee', [
        row('Roaster', g.roaster), row('Origin', g.origin), row('Farm', x?.farm), row('Producer', g.producer), row('Roast date', g.purchaseDate && day(g.purchaseDate)),
        g.cost ? ['Cost', usd(g.cost)] : null,
        g.cost && g.amountG ? ['Cost per gram', `$${(g.cost / g.amountG).toFixed(4)}/g`] : null
      ]],
      ['Usage', [
        mine.length ? ['Brews', String(mine.length)] : null,
        consumed ? ['Consumed', g1(consumed)] : null,
        row('Age at first brew', rest(mine[0])),
        row('Age when finished', rest(mine.at(-1))),
        drippers.length ? [`${brewerWord}s`, drippers.join(', ')] : null
      ]],
      ['Ratings', [
        g.bagRating !== null ? ['Coffee rating', r1(g.bagRating)] : null,
        best ? ['Best brew', `${r1(best.rating!)} on ${day(best.localDate)}`] : null,
        rs.length ? ['Average brew', r1(mean(rs.map((o) => o.rating!)))] : null,
        dialed.length && dialed.length < rs.length ? ['Average once dialed in', r1(mean(dialed.map((o) => o.rating!)))] : null
      ]]
    ),
    note: x?.notes ? cutNote(x.notes) : undefined
  };
}
