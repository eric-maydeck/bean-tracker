import type { DatabaseSync } from 'node:sqlite';
import { BURR_KEYS, COMMON_FIELDS, GEAR_KINDS, isEspressoTool, KIND_FIELDS, TOOL_KINDS, topSpecs, type GearKind, type GearValues, type ToolKind } from '#lib/gear.ts';
import { backdrop } from '#lib/imageBackdrop.ts';
import { wallToInstant } from '#lib/localDate.ts';
import { loadDisowned, ownKey, type GearDetail } from '#lib/server/gearDetails.ts';
import { pooled, type Sample } from '#lib/sample.ts';
import { gearSlugs } from '#lib/slugify.ts';
import { brewerType, cached, type BrewFact } from './facts';
import { bqToolNames, guessedTools, loadBrewTypeOverrides, loadToolKinds, methodGroup, readGear, splitTools } from '../brewGear';
import { brewGroup, type BrewerType } from '#lib/insightsUrl.ts';
import { defaultOn, type GrinderBurrs } from '#lib/burrHistory.ts';
import { loadGrinderBurrs } from '../burrs';
import { countsForRating, onScale } from './ratings';
import { daysBetween, inPeriod, type Period } from './time';
import type { Ratings } from '#lib/insightsUrl.ts';
import { statsLink } from '#lib/gearUrl.ts';
import type { LabOptions } from './lab';

export const RETIRED_AFTER_DAYS = 90;

// Archived names per kind (Bean Conqueror's archive flag), plus `added`: `${kind}\0${name}` -> the earliest Bean Conqueror
// created date (a wall-time 'YYYY-MM-DD...') of the gear's rows, the day we added that gear (a brew can predate it).
export type GearArchive = Record<GearKind, Set<string>> & { added?: Map<string, string>; adjustable?: Set<string>; tools?: Set<string>; guessed?: Set<string>; espressoTools?: Set<string>; disowned?: Set<string>; grinderBurrs?: Map<string, GrinderBurrs & { ticked: string[] }> };
// tools: names Bean Conqueror holds as tools. adjustable: grinder names where any row has Bean Conqueror's adjustable-speed flag. guessed: tool names whose kind is only a guess;
// espressoTools: tool names listed or ticked on an espresso/soup method. disowned: ownKeys the account no longer owns.

// A grinder is archived when every row of that name is; a dripper/filter when every method parsing to it is.
// Cached with the facts: shared between requests, never mutate it.
export const gearArchive = (db: DatabaseSync): GearArchive => cached(db, 'gearArchive', () => loadGearArchive(db));
function loadGearArchive(db: DatabaseSync): GearArchive {
  const all = new Map<string, boolean>(); // `${kind}\0${name}` -> every row archived so far
  const added = new Map<string, string>();
  const note = (kind: GearKind, name: string | null, archived: boolean, created: string | null) => {
    if (!name) return;
    const k = `${kind}\0${name}`;
    all.set(k, (all.get(k) ?? true) && archived);
    if (created && (!added.has(k) || created < added.get(k)!)) added.set(k, created);
  };
  const adjustable = new Set<string>();
  for (const r of db.prepare(`SELECT name, bc_archived AS a, bc_created_at AS c, has_adjustable_speed AS s FROM beanconqueror_grinders`).all() as { name: string; a: number; c: string | null; s: number }[]) {
    note('grinder', r.name, !!r.a, r.c);
    if (r.s && r.name) adjustable.add(r.name);
  }
  const espressoTools = new Set<string>();
  const kinds = loadToolKinds(db), overrides = loadBrewTypeOverrides(db);
  const espressoMethods = new Set<string>();
  for (const r of db.prepare(`SELECT m.id, m.name, m.preparation_style AS style, m.preparation_tools AS tools, m.bc_archived AS a, m.bc_created_at AS c, (SELECT group_concat(t.name, char(31)) FROM beanconqueror_method_tools t WHERE t.method_id = m.id) AS mtools FROM beanconqueror_methods m`).all() as { id: string; name: string; style: string | null; tools: string | null; a: number; c: string | null; mtools: string | null }[]) {
    const mtools = splitTools(r.mtools);
    const group = methodGroup(r.style, r.name, r.tools, overrides);
    if (group !== 'filter') espressoMethods.add(r.id);
    const { dripper, filter } = readGear(r.name, mtools, [], kinds, r.tools, group);
    note('dripper', dripper, !!r.a, r.c);
    note('filter', filter, !!r.a, r.c);
  }
  // Tool rows: archived when every row of the name is, under the tool's kind.
  for (const r of db.prepare(`SELECT name, archived AS a, bc_created_at AS c, method_id AS method FROM beanconqueror_method_tools`).all() as { name: string; a: number; c: string | null; method: string }[]) {
    const name = splitTools(r.name)[0];
    if (!name) continue;
    note(kinds.get(name) ?? 'filter', name, !!r.a, r.c);
    if (espressoMethods.has(r.method)) espressoTools.add(name);
  }
  const out = { added, adjustable, tools: bqToolNames(db), grinderBurrs: loadGrinderBurrs(db, kinds), disowned: loadDisowned(db), guessed: guessedTools(db), espressoTools, ...Object.fromEntries(GEAR_KINDS.map((k) => [k, new Set<string>()])) } as GearArchive;
  for (const [k, v] of all) if (v) { const [kind, name] = k.split('\0'); out[kind as GearKind].add(name); }
  return out;
}

export interface Trophy {
  key: string; kind: GearKind; name: string; brews: number; grams: number;
  rating: number | null; best: number | null; sample: Sample; bags: number; days: number;
  firstUsed: string | null; lastUsed: string | null; // null = no brews
  favorite: { name: string; brews: number } | null;
  favoriteKind: 'basket' | 'filter' | 'dripper' | 'grinder' | null; // what the favorite is: a dripper's basket or filter, a burr set's grinder, else its dripper
  owned: boolean; // false = the account marked it no longer owned
  archived: boolean; retired: boolean; adjustableSpeed: boolean; // grinders only
  tool: boolean; // a Bean Conqueror tool (any TOOL_KINDS card): its Kind can be switched
  brewType: BrewerType | null; // dripper cards: the last brew's type (what the brewer word reads); null for other kinds
  guessed: boolean; // a tool whose kind is only a guess from its name
  kindOptions: ToolKind[]; // the kinds a tool can switch to; empty for non-tools
  // Stored details (exact kind + name match); the picture is our copy, else the original URL, on its backdrop.
  // On a grinder whose default today is a set, `values` shows the set's burr fields; `ownValues` is what the card itself stores.
  values: GearValues; ownValues: GearValues; imageUrl: string | null; image: { src: string; fill: string } | null;
  burrs: { name: string; key: string } | null; // grinders: today's default set
  usedOn: string[]; // burr sets: the grinders listing it
  removable: boolean; // a burr set added by hand (no BQ tool, so no brew ticks it)
  // ISO instants (the page formats them in the browser's zone). Added: the earlier of Bean Conqueror's created time and the lifetime first brew
  // (both local wall time, converted); with no brews, that created time, else the stored row's. Updated: the stored row's last save.
  added: string | null; updatedAt: string | null;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

// What a card reads. Period scopes every count (brews, grams, bags, days, favorite) and the ratings; the Ratings and
// Brews switches reach only the ratings: `scored` is the brews with Once dialed applied (or the same brews),
// `ratings` the Calibrated / All cutoff (countsForRating). First/last used and Retired are lifetime. Coffees
// filters and the other brew filters never apply. Defaults: all time, every raw rating.
// `unused`: burr set names that get a card even with no brews.
export interface TrophyScope { period?: Period; ratings?: Ratings; scored?: readonly BrewFact[]; unused?: readonly string[] }

// One card per piece of gear with a brew in the Period, plus `unused` burr sets.
export function trophyCase(brews: readonly BrewFact[], archive: GearArchive, today: string, scope: TrophyScope = {}, details: readonly GearDetail[] = []): Trophy[] {
  const stored = new Map(details.map((d) => [`${d.kind}\0${d.name}`, d] as const));
  const burrFields = new Set([...COMMON_FIELDS, ...KIND_FIELDS.burrs].map((f) => f.key));
  // A burr set with no card of its own borrows the newest card it has under another tool kind: the image and the shared fields.
  const cardOf = (kind: GearKind, name: string): GearDetail | undefined => {
    const own = stored.get(`${kind}\0${name}`);
    if (own || kind !== 'burrs') return own;
    const other = TOOL_KINDS.flatMap((k) => stored.get(`${k}\0${name}`) ?? []).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    return other && { ...other, values: Object.fromEntries(Object.entries(other.values).filter(([k]) => burrFields.has(k))) };
  };
  const unused = new Set(scope.unused);
  const grinders = [...(archive.grinderBurrs ?? [])];
  const defaultSet = (grinder: string) => defaultOn(archive.grinderBurrs?.get(grinder)?.history ?? [], today);
  const period = scope.period ?? { start: null, end: today }, ratings = scope.ratings ?? 'all';
  const scoredRating = new Map((scope.scored ?? brews).map((b) => [b.id, b] as const));
  // A brew's rating for the cards: its scored copy's, if it counts under the Ratings setting.
  const ratingOf = (b: BrewFact): number | null => {
    const sb = scoredRating.get(b.id);
    return sb && countsForRating(sb, ratings) && sb.rating! > 0 ? sb.rating! : null;
  };
  // The sample counts rated brews before the dial-in skip (`rating ?? dialRating`, as bagSizes and the boards: user ruling
  // 2026-10-17), so Once dialed never knocks a card under the pooled rule; the average itself skips them.
  const sized = (b: BrewFact): boolean => {
    const sb = scoredRating.get(b.id);
    const r = sb ? (sb.rating ?? sb.dialRating ?? null) : null;
    return r !== null && r > 0 && onScale(sb!, ratings);
  };
  const groups = new Map<string, { kind: GearKind; name: string; all: BrewFact[]; xs: BrewFact[] }>();
  const group = (kind: GearKind, name: string) => {
    const k = `${kind}\0${name}`;
    if (!groups.has(k)) groups.set(k, { kind, name, all: [], xs: [] });
    return groups.get(k)!;
  };
  for (const name of unused) group('burrs', name);
  for (const b of brews)
    for (const kind of GEAR_KINDS) {
      for (const name of kind === 'dripper' || kind === 'filter' || kind === 'grinder' ? [b[kind]] : kind === 'burrs' ? b.burrs ?? [] : b.tools?.[kind] ?? []) {
        if (!name) continue;
        const g = group(kind, name);
        g.all.push(b);
        if (inPeriod(b.localDate, period)) g.xs.push(b);
      }
    }
  // A grinder's card links its default set, which may have no card here: it takes part in the slugs all the same.
  const defaults = grinders.flatMap(([g]) => defaultSet(g) ?? []);
  const slugs = new Map(GEAR_KINDS.map((k) => [k, gearSlugs([...[...groups.values()].filter((g) => g.kind === k).map((g) => g.name), ...(k === 'burrs' ? defaults : [])])] as const));
  // A card's partners on a brew: a pour-over dripper's filter, a machine's baskets (its filter when it has none), a filter's dripper; every other kind pairs with its dripper.
  const machine = (b: BrewFact) => b.brewerType === 'espresso' || b.brewerType === 'batch';
  const partnersOf = (kind: GearKind, b: BrewFact, useFilter: boolean): string[] => {
    const one = (n: string | null) => (n ? [n] : []);
    if (kind === 'burrs') return one(b.grinder);
    if (kind !== 'dripper') return one(b.dripper);
    return machine(b) && !useFilter ? b.tools?.basket ?? [] : one(b.filter);
  };
  const out = [...groups.values()].filter((g) => g.xs.length || (g.kind === 'burrs' && unused.has(g.name))).map(({ kind, name, all, xs }): Trophy => {
    const ratedXs = xs.filter((b) => ratingOf(b) !== null);
    const dates = xs.map((b) => b.localDate).sort();
    const life = all.map((b) => b.localDate).sort();
    const firstBrew = all.map((b) => b.localTime).sort()[0]; // 'YYYY-MM-DDTHH:mm'
    const useFilter = kind === 'dripper' && !xs.some((b) => machine(b) && b.tools?.basket?.length);
    const partners = new Map<string, number[]>(), count = new Map<string, number>();
    for (const b of xs)
      for (const p of partnersOf(kind, b, useFilter)) {
        if (!partners.has(p)) partners.set(p, []);
        const r = ratingOf(b);
        if (r !== null) partners.get(p)!.push(r);
        count.set(p, (count.get(p) ?? 0) + 1);
      }
    const fav = [...count].sort(([an, ac], [bn, bc]) =>
      bc - ac || (mean(partners.get(bn)!) ?? -1) - (mean(partners.get(an)!) ?? -1) || an.localeCompare(bn))[0];
    const archived = archive[kind].has(name), owned = !archive.disowned?.has(ownKey(kind, name)), lastUsed = life.at(-1) ?? null;
    const rs = ratedXs.map((b) => ratingOf(b)!);
    const sizedXs = xs.filter(sized);
    const ratedBags = new Set(sizedXs.map((b) => b.coffeeId).filter((c) => c != null)).size;
    const tool = !!archive.tools?.has(name) && (TOOL_KINDS as readonly string[]).includes(kind);
    const det = cardOf(kind, name), src = det ? det.imageCopy ?? det.imageUrl : null;
    const ownValues = det?.values ?? {};
    let values = ownValues;
    const set = kind === 'grinder' ? defaultSet(name) : null;
    if (set !== null) { // all four burr fields come from the set, so a set with no size shows none, never the grinder's
      const from = cardOf('burrs', set)?.values ?? {};
      values = Object.fromEntries(Object.entries(ownValues).filter(([k]) => !(BURR_KEYS as readonly string[]).includes(k)));
      for (const k of BURR_KEYS) if (from[k] !== undefined) values[k] = from[k];
    }
    const created = archive.added?.get(`${kind}\0${name}`);
    const first = [created, firstBrew].filter((d): d is string => !!d).map(wallToInstant).sort()[0];
    return {
      key: `${kind}-${slugs.get(kind)!.get(name)}`, kind, name, brews: xs.length,
      grams: xs.reduce((s, b) => s + (b.dose ?? 0), 0),
      rating: mean(rs), best: rs.length ? Math.max(...rs) : null,
      sample: pooled(ratedBags, sizedXs.length, rs.length),
      bags: new Set(xs.map((b) => b.coffeeId).filter((c) => c != null)).size,
      days: new Set(dates).size, firstUsed: life[0] ?? null, lastUsed,
      favorite: fav ? { name: fav[0], brews: fav[1] } : null,
      favoriteKind: !fav ? null : kind === 'burrs' ? 'grinder' : kind !== 'dripper' ? 'dripper' : useFilter ? 'filter' : 'basket',
      values, ownValues, imageUrl: det?.imageUrl ?? null, image: src ? { src, fill: backdrop(det!.imageFill) } : null,
      added: first ?? det?.createdAt ?? null, updatedAt: det?.updatedAt ?? null,
      burrs: set === null ? null : { name: set, key: `burrs-${slugs.get('burrs')!.get(set)}` },
      usedOn: kind === 'burrs' ? grinders.filter(([, g]) => g.sets.includes(name)).map(([g]) => g).sort() : [],
      removable: kind === 'burrs' && !tool,
      owned, archived, tool, brewType: kind === 'dripper' ? all.at(-1)!.brewerType : null, guessed: tool && !!archive.guessed?.has(name),
      kindOptions: !tool ? [] : archive.espressoTools?.has(name) || isEspressoTool(kind) || all.some((b) => brewGroup(b.brewerType) !== 'filter') ? [...TOOL_KINDS] : ['filter', 'burrs', 'accessory'], adjustableSpeed: kind === 'grinder' && !!archive.adjustable?.has(name), retired: !owned || archived || (lastUsed !== null && daysBetween(lastUsed, today) > RETIRED_AFTER_DAYS)
    };
  });
  const order = (k: GearKind) => GEAR_KINDS.indexOf(k);
  return out.sort((a, b) => order(a.kind) - order(b.kind) || b.brews - a.brews || a.name.localeCompare(b.name));
}

// The Stats Gear tab's "Your gear" panel: every non-retired piece of gear, in showcase order, with what its card and tip show
// (photo or null, figures, up to 2 filled-in specs). Null when there is none.
export interface GearPanelCard {
  key: string; name: string; kind: GearKind; image: { src: string; fill: string } | null;
  rating: number | null; brews: number; grams: number; specs: [string, string][];
}
export function gearPanel(trophies: readonly Trophy[]): GearPanelCard[] | null {
  const cards = trophies.filter((t) => !t.retired && t.kind !== 'accessory' && t.kind !== 'burrs' && !isEspressoTool(t.kind)).map((t) => ({
    key: t.key, name: t.name, kind: t.kind, image: t.image, rating: t.rating, brews: t.brews, grams: t.grams, specs: topSpecs(t, 2)
  }));
  return cards.length ? cards : null;
}

// The Stats link of every card, keyed by trophy key. A card exists only for gear with brews, and Stats' pickers list every brewed
// dripper, filter and grinder, plus its machines, soup brewers and baskets. A grinder, machine, soup brewer or basket
// links by the lab's own slug, found by NAME (the card key's slug can differ: machines are slugged with the drippers here, apart there);
// one the lab lacks gets no link (a grinder keeps its key slug). Portafilters, tampers, puck screens and burr sets have none.
export function statsLinks(trophies: readonly Trophy[], lab: LabOptions): Record<string, string> {
  const list = (t: Trophy) => t.kind === 'grinder' ? lab.grinders : t.kind === 'basket' ? lab.baskets
    : t.kind !== 'dripper' ? null : t.brewType === 'espresso' || t.brewType === 'batch' ? lab.machines : t.brewType === 'soup' ? lab.soupbrewers : null;
  return Object.fromEntries(trophies.filter((t) => t.kind !== 'burrs' && (!isEspressoTool(t.kind) || t.kind === 'basket')).flatMap((t) => {
    const l = list(t), slug = l?.find((x) => x.name === t.name)?.slug;
    return l && !slug && t.kind !== 'grinder' ? [] : [[t.key, statsLink(t, slug)] as const];
  }));
}
