// Pure decisions behind CoffeeForm's fill UI. Client-safe (no $lib/server
// imports) so the component can use it; unit-tested because there's no
// component-test layer.

import type { CoffeeRow, RoastLevelRow } from './types';

export type RestHistoryRow = Pick<CoffeeRow, 'id' | 'roaster' | 'roast_degrees' | 'rest_days_low' | 'rest_days_high'>;
export interface RestSuggestion {
  low: number;
  high: number;
  note: string;
}

// After a failed fill the URL field goes back to what it held before that
// fill; the tried URL is offered for saving anyway unless it's the same.
export function afterFailedFill(
  tried: string,
  lastFilled: string | null,
  original: string
): { revertTo: string; offer: string | null } {
  const revertTo = lastFilled ?? original;
  return { revertTo, offer: tried !== revertTo ? tried : null };
}

// Keyed by the beans number, so renaming a level changes nothing.
// ponytail: fixed table for the light end the user buys; add a step here when it needs a default.
const REST_DEFAULTS: Record<number, [number, number]> = {
  0.5: [70, 365],
  1: [42, 150],
  1.5: [28, 120],
  2: [28, 90],
  2.5: [14, 60]
};

// 1) the most common complete (low, high) pair among this roaster's coffees
// at this level; a tie goes to the newest coffee's pair (highest id: ids are
// insertion order; sheet-imported rows' created_at was backfilled from Bean
// Conqueror/roast dates, so it's approximate); 2) else the level's default;
// 3) else null.
export function suggestRest(
  roaster: string | null,
  level: { name: string; degrees: number } | null,
  history: RestHistoryRow[]
): RestSuggestion | null {
  if (!level) return null;
  const same = roaster ? history.filter((r) => r.roaster === roaster && r.roast_degrees === level.degrees) : [];
  const pairs = new Map<string, { low: number; high: number; n: number; newest: number }>();
  for (const r of same) {
    if (r.rest_days_low == null || r.rest_days_high == null) continue;
    const key = `${r.rest_days_low}/${r.rest_days_high}`;
    const p = pairs.get(key) ?? { low: r.rest_days_low, high: r.rest_days_high, n: 0, newest: -Infinity };
    p.n++;
    p.newest = Math.max(p.newest, r.id);
    pairs.set(key, p);
  }
  const best = [...pairs.values()].sort((a, b) => b.n - a.n || b.newest - a.newest)[0];
  if (best) {
    const basis = best.n === same.length ? `your ${best.n}` : `${best.n} of your ${same.length}`;
    return {
      low: best.low,
      high: best.high,
      note: `Typical rest for ${roaster} ${level.name} coffees: ${best.low} to ${best.high} days (based on ${basis}).`
    };
  }
  const d = REST_DEFAULTS[level.degrees];
  return d ? { low: d[0], high: d[1], note: `Typical rest for ${level.name} coffees: ${d[0]} to ${d[1]} days.` } : null;
}

// The picker offers whole steps only when half steps are off; a coffee's own kept half step is added in its place.
export function formLevelOptions(offered: RoastLevelRow[], own: string | null | undefined, shown: number | null | undefined): RoastLevelRow[] {
  if (!own || shown == null || offered.some((l) => l.roast_level === own)) return offered;
  return [...offered, { roast_level: own, degrees_of_roast: shown }].sort((a, b) => a.degrees_of_roast - b.degrees_of_roast);
}

// The picked level for the rest suggestion. While it is still the step of `from` (the coffee, or a clone's prefill),
// that one's exact number stands: it may show rounded.
export function pickedRoast(
  options: RoastLevelRow[],
  name: string,
  from: { roast_degrees?: number | null; roast_shown?: number | null } | null
): { name: string; degrees: number } | null {
  const picked = options.find((l) => l.roast_level === name);
  if (!picked) return null;
  const exact = picked.degrees_of_roast === from?.roast_shown ? from.roast_degrees : null;
  return { name, degrees: exact ?? picked.degrees_of_roast };
}

// A suggestion may only land on empty rest fields, or on fields still
// holding the previous suggestion untouched: typed or saved values win.
export function canReplaceRest(low: string, high: string, last: { low: number; high: number } | null): boolean {
  if (low.trim() === '' && high.trim() === '') return true;
  return last != null && low.trim() === String(last.low) && high.trim() === String(last.high);
}

// True when any field differs from the baseline snapshot — including a
// checkbox becoming present/absent (FormData omits an unchecked one
// entirely). Used to skip applying "no edits happened" as a pointless
// staged update.
export function fieldsChanged(current: Record<string, string>, baseline: Record<string, string>): boolean {
  const keys = new Set([...Object.keys(current), ...Object.keys(baseline)]);
  for (const key of keys) {
    if (current[key] !== baseline[key]) return true;
  }
  return false;
}
