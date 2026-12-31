import type { DatabaseSync } from 'node:sqlite';
import { processGroup, type ProcessGroup } from '#lib/processGroups.ts';
import { gearOfRow, loadToolKinds, toolColumns } from '../brewGear';
import { grindValue, restDays, loadFacts } from '../insights/facts';
import { bcLocalTime, addDays } from '../insights/time';
import { localToday } from '../localToday';
import { getGearDetails, loadDisowned, ownKey } from '../gearDetails';
import { OWN_DATA_ONLY } from '#lib/gear.ts';
import { recipeSlugs } from '#lib/recipeSlug.ts';
import { burrLabel } from '#lib/grindOn.ts';
import { listRecipes } from '../recipes';

// recipeSlug: the /recipes/<slug> path part, from the one server-side slug source (recipeSlugs).
export interface BrewRow {
  id: number; coffeeId: number; slug: string; roaster: string; coffeeName: string;
  origin: string | null; processGroup: ProcessGroup; roastLevel: string | null; localTime: string; restDays: number | null;
  grinder: string | null; grind: string | null; grindNum: number | null; dripper: string | null; filter: string | null;
  tempC: number | null; dose: number | null; waterG: number | null; water: string | null;
  recipeId: number | null; recipeName: string | null; recipeSlug?: string | null; rating: number | null; best: boolean; notes: string | null;
  // Archived in BQ, or that piece no longer owned: still evidence, never offered.
  decaf: boolean; grinderArchived: boolean; dripperArchived: boolean; filterArchived: boolean;
  // From the brew's fact: its burr sets (empty = stock) and the grinder's name for grind figures (null: two sets, or none).
  burrs?: string[]; grindOn?: string | null;
  gearHidden?: true; // gear and grind setting blanked for this viewer (withoutGear)
  grinderGone: boolean; // it, or the brew's one set, no longer owned: its settings are still listed, labelled as reference only
}
// Pool key: 'cone' / 'any' or the name itself (own-data gear, or a dripper with no shape on file).
export interface GearClass {
  dripper: (name: string | null) => string; filter: (name: string | null) => string;
  // Could this filter be used with this dripper, by the gear details' shapes? null = a shape is not on file.
  filterFits?: (dripper: string, filter: string) => boolean | null;
  // A device's own paper (Size on file other than 01 / 02 / 155 / 185, e.g. "Standard Aeropress").
  deviceFilter?: (filter: string) => boolean;
}
export interface CoffeeDetails {
  id: number; slug: string; roaster: string; coffeeName: string; roastDate: string | null; restDays: number | null;
  gramsLeft: number | null; processing: string | null; origin: string | null; roastLevel: string | null; decaf: boolean;
  status: 'backlog' | 'open' | 'archive';
}

interface Raw {
  id: number; at: string; coffee_id: number; slug: string | null; roaster: string; coffee_name: string; origin: string | null;
  processing: string | null; roast_level: string | null; roast_date: string | null; fs: string | null; fe: string | null;
  grinder: string | null; grind: string | null; method: string | null; tools: string | null; ticked: string | null; mtools: string | null; temp: number | null; dose: number | null;
  water_g: number | null; water: string | null; recipe_id: number | null; recipe_name: string | null; rating: number | null;
  best: number; notes: string | null; decaf: number; grinder_archived: number | null; method_archived: number | null;
}

const pos = (n: number | null) => (n && n > 0 ? n : null);

// Every brew on a linked coffee, once. Archived and no-longer-owned gear stays: its brews are evidence (R1 only hides it from lists).
export function loadBrewRows(db: DatabaseSync, noCost = false): BrewRow[] {
  const rows = db.prepare(
    `SELECT b.id, b.bc_created_at AS at, c.id AS coffee_id, c.slug, c.roaster, c.coffee_name, c.origin, c.processing, rn.name AS roast_level,
            c.roast_date, c.frozen_start_date AS fs, c.frozen_end_date AS fe, g.name AS grinder, b.grind_setting AS grind,
            m.name AS method, m.preparation_tools AS tools, ${toolColumns()}, b.brew_temperature AS temp, b.ground_coffee_g AS dose,
            b.water_amount_g AS water_g, COALESCE(w.name, b.water) AS water, rec.id AS recipe_id, rec.name AS recipe_name,
            b.rating, b.best_brew AS best, b.notes, c.decaf, g.bc_archived AS grinder_archived, m.bc_archived AS method_archived
     FROM beanconqueror_brews b
     JOIN beanconqueror_beans bean ON bean.id = b.bean_id
     JOIN coffees c ON c.id = bean.coffee_id
     LEFT JOIN roast_names rn ON rn.degrees = c.roast_degrees
     LEFT JOIN beanconqueror_grinders g ON g.id = b.mill_id
     LEFT JOIN beanconqueror_methods m ON m.id = b.preparation_id
     LEFT JOIN beanconqueror_waters w ON w.id = b.water_id
     LEFT JOIN brew_recipe_matches x ON x.brew_id = b.id
     LEFT JOIN recipes rec ON rec.id = x.recipe_id
     ORDER BY b.bc_created_at, b.id`
  ).all() as unknown as Raw[];
  const slugs = recipeSlugs(listRecipes(db));
  const kinds = loadToolKinds(db);
  const disowned = loadDisowned(db);
  const gone = (kind: string, name: string | null) => !!name && disowned.has(ownKey(kind, name));
  const facts = new Map(loadFacts(db, noCost).brews.map((b) => [b.id, b]));
  return rows.map((r) => {
    const { burrs = [], grindOn } = facts.get(r.id)!;
    const { dripper, filter } = gearOfRow(r, kinds); // not spread: its tools and filter list would reach the page
    const localTime = bcLocalTime(r.at);
    const grind = r.grind?.trim() || null;
    const grinderOff = gone('grinder', r.grinder), setOff = burrs.length === 1 && gone('burrs', burrs[0]);
    return {
      id: r.id, coffeeId: r.coffee_id, slug: r.slug ?? '', roaster: r.roaster, coffeeName: r.coffee_name, origin: r.origin,
      processGroup: processGroup(r.processing), roastLevel: r.roast_level, localTime,
      restDays: restDays(r.roast_date, r.fs, r.fe, localTime.slice(0, 10)),
      grinder: r.grinder, grind, grindNum: grindValue(grind), dripper, filter,
      tempC: pos(r.temp), dose: pos(r.dose), waterG: pos(r.water_g), water: r.water,
      recipeId: r.recipe_id, recipeName: r.recipe_name, recipeSlug: r.recipe_id === null ? null : slugs.get(r.recipe_id) ?? null, rating: pos(r.rating), best: r.best === 1, notes: r.notes?.trim() || null,
      decaf: r.decaf === 1, grinderArchived: r.grinder_archived === 1 || grinderOff, grinderGone: grinderOff || (setOff && r.grinder_archived !== 1), // a gone set doesn't bring back a BQ-archived grinder
      // A gone set is named even when it's the only one brewed: the grinder itself is still owned.
      burrs, grindOn: setOff && !grinderOff && r.grinder ? burrLabel(r.grinder, burrs[0]) : grindOn,
      dripperArchived: r.method_archived === 1 || gone('dripper', dripper), filterArchived: r.method_archived === 1 || gone('filter', filter)
    };
  });
}

// Which drippers/filters pool together: Conical drippers share 'cone'; own-data gear stands alone; the rest of the
// filters share 'any'. A dripper with no Shape on file stands alone.
export function loadGearClass(db: DatabaseSync): GearClass {
  const d = getGearDetails(db);
  const of = (kind: string, name: string | null) => d.find((x) => x.kind === kind && x.name === name)?.values;
  const own = (kind: string, name: string | null) => of(kind, name)?.ownData === OWN_DATA_ONLY;
  const device = (filter: string) => { const f = String(of('filter', filter)?.fits ?? ''); return !!f && !['01', '02', '155', '185'].includes(f); };
  return {
    deviceFilter: device,
    dripper: (name) => (!name || own('dripper', name) ? (name ?? '') : of('dripper', name)?.shape === 'Conical' ? 'cone' : name),
    filter: (name) => (!name || own('filter', name) ? (name ?? '') : 'any'),
    filterFits: (dripper, filter) => {
      const ds = of('dripper', dripper), fs = of('filter', filter);
      if (!ds?.shape || !fs?.shape) return null;
      if (device(filter)) return false; // only where it's been used (a chip), never offered by shape
      const shapes: Record<string, string[]> = { Conical: ['Cone'], Wave: ['Wave'], 'Flat bottom': ['Wave', 'Flat-bottom basket'], Hybrid: ['Cone', 'Wave'] };
      if (!shapes[String(ds.shape)]) return null;
      // Shape only: sizes don't gate it (user brews 01 papers in 02 V60s).
      return shapes[String(ds.shape)].includes(String(fs.shape));
    }
  };
}

// The rows for a visitor who may not see the account's gear (#318): no gear name on any of them, so nothing worked out from them can
// name it. The grind setting goes too: "1.4.3" or "8.0" alone can give the grinder away.
export const withoutGear = (rows: BrewRow[]): BrewRow[] =>
  rows.map((r) => ({ ...r, grinder: null, grind: null, grindNum: null, dripper: null, filter: null, burrs: [], grindOn: null, gearHidden: true }));

// Gear for the pickers, archived (R1) and no longer owned left out. Rows arrive oldest first. Grinders: used in the last 365 days, newest first.
// Drippers: the last 365 days by use, the rest of the non-archived ones as `otherDrippers`.
// Filters for a `dripper` (round 7): chips = the ones used with it in the last 365 days, ignoring one-offs (>= 2 brews, or
// any in the last 90 days); `otherFilters` = the other non-archived filters whose gear-detail shape fits the
// dripper; with no shape on file for either, only filters used with at least 2 other drippers of its class. With no dripper: every filter, the rest as other.
export interface GearOptions { grinders: string[]; drippers: string[]; otherDrippers: string[]; filters: string[]; otherFilters: string[] }
export function gearOptions(rows: BrewRow[], today = localToday(), dripper?: string | null, gc?: GearClass): GearOptions {
  const since = addDays(today, -365), recentDay = addDays(today, -90);
  const all = [...rows].reverse(), recent = all.filter((r) => r.localTime.slice(0, 10) >= since);
  const list = (src: BrewRow[], pick: (r: BrewRow) => string | null, skip: (r: BrewRow) => boolean) =>
    [...new Set(src.filter((r) => !skip(r)).flatMap((r) => pick(r) ?? []))];
  const byUse = (src: BrewRow[], pick: (r: BrewRow) => string | null) => {
    const n = new Map<string, number>();
    for (const r of src) if (!r.dripperArchived && pick(r)) n.set(pick(r)!, (n.get(pick(r)!) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1]).map(([k]) => k); // stable: newest first among ties
  };
  const drippers = byUse(recent, (r) => r.dripper);
  // Filters of `src` (newest first) that are not one-offs.
  const real = (src: BrewRow[]) => list(src, (r) => r.filter, (r) => r.filterArchived).filter((f) => {
    const fs = src.filter((r) => r.filter === f && !r.filterArchived);
    return fs.length >= 2 || fs.some((r) => r.localTime.slice(0, 10) >= recentDay);
  });
  let filters: string[], otherFilters: string[];
  if (dripper) {
    filters = real(recent.filter((r) => r.dripper === dripper));
    const kin = gc ? all.filter((r) => r.dripper && r.dripper !== dripper && gc.dripper(r.dripper) === gc.dripper(dripper)) : [];
    // the class's own filters: used with at least 2 different drippers of the class (one dripper's odd filter doesn't count)
    const siblings = (f: string) => real(kin).includes(f) && new Set(kin.filter((r) => r.filter === f && !r.filterArchived).map((r) => r.dripper)).size >= 2;
    // Every filter that could fit this dripper by the gear details; without a shape on file, the class's own filters.
    // A dripper that only takes its device's own paper (all chips device filters) gets no Other.
    const deviceOnly = filters.length > 0 && filters.every((f) => gc?.deviceFilter?.(f));
    otherFilters = deviceOnly ? [] : list(all, (r) => r.filter, (r) => r.filterArchived).filter((f) => !filters.includes(f) && (gc?.filterFits?.(dripper, f) ?? siblings(f)));
  } else {
    filters = list(recent, (r) => r.filter, (r) => r.filterArchived);
    otherFilters = list(all, (r) => r.filter, (r) => r.filterArchived).filter((f) => !filters.includes(f));
  }
  return {
    grinders: list(recent, (r) => r.grinder, (r) => r.grinderArchived),
    drippers, otherDrippers: list(all, (r) => r.dripper, (r) => r.dripperArchived).filter((d) => !drippers.includes(d)),
    filters, otherFilters
  };
}

// The most used of each over the last 30 brews that still have non-archived gear; ties go to the most recent.
// The filter is the chosen dripper's own most used (its last 30 brews), else the global one.
export function gearDefaults(rows: BrewRow[], dripper?: string | null): { grinder: string | null; dripper: string | null; filter: string | null } {
  const top = (pick: (r: BrewRow) => string | null, skip: (r: BrewRow) => boolean, only: (r: BrewRow) => boolean = () => true) => {
    const c = new Map<string, number>();
    for (const r of rows.filter((r) => !skip(r) && only(r) && pick(r)).slice(-30).reverse()) c.set(pick(r)!, (c.get(pick(r)!) ?? 0) + 1);
    return [...c].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null; // stable sort: first-seen (most recent) wins ties
  };
  const d = top((r) => r.dripper, (r) => r.dripperArchived);
  const filter = (dripper ?? d) ? top((r) => r.filter, (r) => r.filterArchived, (r) => r.dripper === (dripper ?? d)) : null;
  return { grinder: top((r) => r.grinder, (r) => r.grinderArchived), dripper: d, filter: filter ?? top((r) => r.filter, (r) => r.filterArchived) };
}

// E8: this coffee's own most used gear first (`mine` = its brews), the global defaults where it has none. The default
// dripper never follows `dripper` (the pick): the URL omits a value equal to its default, so an echo here made a later
// filter pick drop the dripper. Only the default filter follows the dripper.
export function coffeeGearDefaults(rows: BrewRow[], mine: BrewRow[], dripper?: string | null) {
  const own = gearDefaults(mine, dripper), all = gearDefaults(rows, dripper), d = dripper ?? own.dripper ?? all.dripper;
  const ownFilter = mine.some((r) => r.dripper === d && !r.filterArchived && r.filter);
  return { grinder: own.grinder ?? all.grinder, dripper: own.dripper ?? all.dripper, filter: ownFilter ? own.filter : gearDefaults(rows, d).filter };
}

export function coffeeDetails(db: DatabaseSync, slug: string, today: string): CoffeeDetails | null {
  const c = db.prepare(
    `SELECT c.id, c.slug, c.roaster, c.coffee_name, c.roast_date, c.frozen_start_date AS fs, c.frozen_end_date AS fe, c.amount_g,
            c.processing, c.origin, rn.name AS roast_level, c.decaf, c.status,
            (SELECT COALESCE(SUM(b.ground_coffee_g), 0) FROM beanconqueror_brews b
             JOIN beanconqueror_beans bean ON bean.id = b.bean_id WHERE bean.coffee_id = c.id) AS used
     FROM coffees c LEFT JOIN roast_names rn ON rn.degrees = c.roast_degrees WHERE c.slug = ?`
  ).get(slug) as { id: number; slug: string; roaster: string; coffee_name: string; roast_date: string | null; fs: string | null;
    fe: string | null; amount_g: number | null; processing: string | null; origin: string | null; roast_level: string | null; decaf: number; status: CoffeeDetails['status']; used: number } | undefined;
  if (!c) return null;
  return {
    id: c.id, slug: c.slug, roaster: c.roaster, coffeeName: c.coffee_name, roastDate: c.roast_date,
    restDays: restDays(c.roast_date, c.fs, c.fe, today), gramsLeft: c.amount_g === null ? null : Math.max(0, c.amount_g - c.used),
    processing: c.processing, origin: c.origin, roastLevel: c.roast_level, decaf: c.decaf === 1, status: c.status
  };
}
