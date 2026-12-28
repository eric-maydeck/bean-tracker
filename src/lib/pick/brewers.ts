import type { GearSection } from '#lib/gear.ts';
import { customId } from './custom';
import { CAP, splitCrits } from './pool';
import { DEFAULT_RULES, parseGameRules } from './rules';
import type { GameRules, PickItem } from './types';

export const BREWER_SECTIONS = ['drippers', 'machines', 'brewers'] as const satisfies readonly GearSection[];
export type BrewerSection = (typeof BREWER_SECTIONS)[number];
export type GroupKey = 'shape' | 'material' | 'flow' | 'machineStyle' | 'brewType';

export const SECTION_ROWS: Record<BrewerSection, { key: GroupKey; label: string }[]> = {
  drippers: [{ key: 'shape', label: 'Shape' }, { key: 'flow', label: 'Flow' }],
  machines: [{ key: 'machineStyle', label: 'Style' }],
  brewers: [{ key: 'brewType', label: 'Brew type' }]
};
const GROUP_KEYS: GroupKey[] = ['shape', 'material', 'flow', 'machineStyle', 'brewType']; // material is one row across types, see materialRow

export interface PickBrewer extends PickItem { // sub = brand
  key: string; brand: string | null; section: BrewerSection; typeLabel: string; archived: boolean;
  gone?: boolean; // no longer owned: only ever a shared link's own view
  groups: Partial<Record<GroupKey, string>>; brews: number; lastUsed: string;
  info: { size: string | null; heating: string | null; groupSize: string | null; rating: number | null; favorite: { label: string; name: string } | null };
}

const SORTS = ['unused-longest', 'recent', 'most', 'least', 'name', 'type'] as const;
const MODES = ['all', 'type', 'specific'] as const;
export type BrewerSort = (typeof SORTS)[number];

export interface BrewerRules extends GameRules {
  mode: (typeof MODES)[number];
  typesOff: BrewerSection[]; // switched off, so new gear is in play
  valuesOff: Partial<Record<GroupKey, string[]>>; // normalized values
  specific: number[];
  archived: boolean;
  sort: BrewerSort;
}

export const BREWER_DEFAULTS: BrewerRules = {
  ...parseGameRules(null, { ...DEFAULT_RULES, repeats: true }),
  mode: 'all',
  typesOff: [],
  valuesOff: {},
  specific: [],
  archived: false,
  sort: 'unused-longest'
};

/** Spot crits only with 5 or more brewers, as custom coffee lists do. */
export const brewerDefaults = (n: number): BrewerRules => ({ ...BREWER_DEFAULTS, critSuccessOn: n >= 5, critFailOn: n >= 5 });

export const normValue = (v: string | undefined): string => v?.trim().toLowerCase() ?? '';

/** Per-field fallback to BREWER_DEFAULTS; never throws. */
export function parseBrewerRules(raw: unknown): BrewerRules {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
  const off = (r.valuesOff && typeof r.valuesOff === 'object' ? r.valuesOff : {}) as Record<string, unknown>;
  const valuesOff: BrewerRules['valuesOff'] = {};
  for (const key of GROUP_KEYS) {
    const values = list(off[key]).filter((v): v is string => typeof v === 'string');
    if (values.length) valuesOff[key] = [...new Set(values.map(normValue))];
  }
  return {
    ...parseGameRules(raw, BREWER_DEFAULTS),
    mode: MODES.find((m) => m === r.mode) ?? BREWER_DEFAULTS.mode,
    typesOff: BREWER_SECTIONS.filter((s) => list(r.typesOff).includes(s)),
    valuesOff,
    specific: [...new Set(list(r.specific).filter((n): n is number => Number.isInteger(n)))],
    archived: typeof r.archived === 'boolean' ? r.archived : BREWER_DEFAULTS.archived,
    sort: SORTS.find((s) => s === r.sort) ?? BREWER_DEFAULTS.sort
  };
}

export interface ValueRow { key: GroupKey; label: string; values: { value: string; label: string; count: number; on: boolean }[] }
export interface TypeView { section: BrewerSection; count: number; on: boolean; rows: ValueRow[] }

const allowed = (brewers: PickBrewer[], rules: BrewerRules) => brewers.filter((b) => rules.archived || !b.archived);

function valueRow(mine: PickBrewer[], rules: BrewerRules, key: GroupKey, label: string): ValueRow {
  const found = new Map<string, ValueRow['values'][number]>();
  for (const b of mine) {
    const value = normValue(b.groups[key]);
    const v = found.get(value) ?? { value, label: value ? b.groups[key]!.trim() : 'Not set', count: 0, on: !rules.valuesOff[key]?.includes(value) };
    v.count++;
    found.set(value, v);
  }
  return { key, label, values: [...found.values()].sort((a, b) => +!a.value - +!b.value || b.count - a.count || a.label.localeCompare(b.label)) };
}

const hasMaterial = (b: PickBrewer) => b.section !== 'machines'; // a machine has no Material field

/** One Material row for every checked type; null (and no filter) with fewer than 2 materials. */
export function materialRow(brewers: PickBrewer[], rules: BrewerRules): ValueRow | null {
  const row = valueRow(allowed(brewers, rules).filter((b) => hasMaterial(b) && !rules.typesOff.includes(b.section)), rules, 'material', 'Material');
  return row.values.length > 1 ? row : null;
}

/** All 3 sections with their value rows. A row with fewer than 2 values is left out (and so never filters). */
export function brewerTypes(brewers: PickBrewer[], rules: BrewerRules): TypeView[] {
  const list = allowed(brewers, rules);
  return BREWER_SECTIONS.map((section) => {
    const mine = list.filter((b) => b.section === section);
    const rows = SECTION_ROWS[section].map(({ key, label }) => valueRow(mine, rules, key, label));
    return { section, count: mine.length, on: mine.length > 0 && !rules.typesOff.includes(section), rows: rows.filter((r) => r.values.length > 1) };
  });
}

const byName = (a: PickBrewer, b: PickBrewer) => a.name.localeCompare(b.name);
const oldest = (a: PickBrewer, b: PickBrewer) => a.lastUsed.localeCompare(b.lastUsed);
const SORTERS: Record<BrewerSort, (a: PickBrewer, b: PickBrewer) => number> = {
  'unused-longest': oldest,
  recent: (a, b) => oldest(b, a),
  most: (a, b) => b.brews - a.brews,
  least: (a, b) => a.brews - b.brews,
  name: byName,
  type: (a, b) => BREWER_SECTIONS.indexOf(a.section) - BREWER_SECTIONS.indexOf(b.section) || oldest(a, b)
};

/** The pool and both crits for a day; ties sort by name. */
export function resolveBrewers(brewers: PickBrewer[], rules: BrewerRules, out: Set<number>): ReturnType<typeof splitCrits<PickBrewer>> {
  const live = allowed(brewers, rules).filter((b) => !out.has(b.id));
  const chosen = new Set([
    ...(rules.critSuccessOn && rules.critSuccessMode === 'specific' ? rules.critSuccess : []),
    ...(rules.critFailOn && rules.critFailMode === 'specific' ? rules.critFail : [])
  ]);
  const views = rules.mode === 'type' ? brewerTypes(brewers, rules) : [];
  const material = rules.mode === 'type' ? materialRow(brewers, rules) : null;
  const allows = (r: ValueRow, b: PickBrewer) => r.values.find((v) => v.value === normValue(b.groups[r.key]))!.on;
  const inPlay = (b: PickBrewer) => {
    if (rules.mode === 'specific') return rules.specific.includes(b.id);
    if (rules.mode === 'all') return true;
    const view = views.find((t) => t.section === b.section)!;
    return view.on && view.rows.every((r) => allows(r, b)) && (!material || !hasMaterial(b) || allows(material, b));
  };
  const list = live.filter((b) => !chosen.has(b.id) && inPlay(b)).sort((a, b) => SORTERS[rules.sort](a, b) || byName(a, b));
  const byId = new Map(live.map((b) => [b.id, b]));
  return splitCrits({ pool: list.slice(0, CAP), sittingOut: list.slice(CAP) }, rules, (ids) => ids.flatMap((id) => byId.get(id) ?? []));
}

/** A typed list as brewers. The list order stands in for `lastUsed` (made-up dates, the first name oldest). */
export const customBrewers = (names: string[]): PickBrewer[] =>
  names.map((name, i) => ({
    id: customId(name), name, key: '', sub: '', brand: null, image: null, fill: null, section: 'brewers', typeLabel: '', archived: false, groups: {}, brews: 0,
    lastUsed: new Date(Date.UTC(2000, 0, 1 + i)).toISOString().slice(0, 10),
    info: { size: null, heating: null, groupSize: null, rating: null, favorite: null }
  }));

/** A typed list has no types, archive or history: every name counts, and only the list order or the names can sort it. */
export const customBrewerRules = (r: BrewerRules): BrewerRules => ({
  ...r, mode: 'all', archived: true, sort: r.sort === 'recent' || r.sort === 'name' ? r.sort : 'unused-longest'
});
