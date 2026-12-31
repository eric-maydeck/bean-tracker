// Mutates the passed-in Map directly rather than returning a new one —
// this is the idiomatic Svelte 5 pattern for the SvelteMap case: a
// component declares `pending = $state(new SvelteMap<number, PendingChange>())`
// and calling `.set()`/`.delete()` on that Map (which these functions do
// internally) triggers reactivity on its own. Plain `$state(new Map())`
// does NOT provide reactivity for in-place Map mutations in Svelte 5 —
// `$state()`'s proxy only wraps plain objects/arrays, not built-in
// Map/Set — so callers needing reactivity should wrap with `SvelteMap`
// from `svelte/reactivity` instead of a plain `Map`. No
// `pending = pendingWithChange(pending, ...)` reassignment dance needed
// at call sites either way.

import type { CoffeeRow } from './types';
import { COFFEE_ORIGIN_FIELDS } from './types';

export interface PendingChange {
  fields?: Record<string, string>;
  statusAction?: string;
}

export function stageFieldChange(
  pending: Map<number, PendingChange>,
  id: number,
  fields: Record<string, string>
): void {
  const existing = pending.get(id) ?? {};
  pending.set(id, { ...existing, fields });
}

export function stageStatusAction(
  pending: Map<number, PendingChange>,
  id: number,
  statusAction: string
): void {
  const existing = pending.get(id) ?? {};
  // Clicking the same status action again un-stages it (Spec Decision 4 /
  // Non-goals): rather than requiring "Discard changes", which would throw
  // away every other row's pending work too, a repeat click just removes
  // this one staged action.
  if (existing.statusAction === statusAction) {
    if (existing.fields) {
      pending.set(id, { fields: existing.fields });
    } else {
      pending.delete(id);
    }
    return;
  }
  const next: PendingChange = { statusAction };
  // Staging 'delete' drops any staged field edit for the same entry —
  // editing fields on a coffee you're about to delete doesn't make sense,
  // and a stale/invalid staged field edit would otherwise block the delete
  // with a confusing validation error. Only applies when this is a
  // genuinely new stage (not the un-stage case handled above).
  if (statusAction !== 'delete' && existing.fields) {
    next.fields = existing.fields;
  }
  pending.set(id, next);
}

export function clearPending(pending: Map<number, PendingChange>, id: number): void {
  pending.delete(id);
}

export function hasPending(pending: Map<number, PendingChange>): boolean {
  return pending.size > 0;
}

// The merge intentionally produces a value whose fields may be strings
// where CoffeeRow expects numbers (pendingFields comes from captured
// FormData) — safe here because CoffeeForm only ever interpolates these
// into <input value=...> attributes, which stringifies regardless.
export function mergeStagedCoffee(coffee: CoffeeRow, pendingFields: Record<string, string> | undefined): CoffeeRow {
  if (!pendingFields) return coffee;
  const { roast_level: level, opened_roast_level: opened } = pendingFields;
  return {
    ...coffee,
    ...pendingFields,
    // A level the staged form did not change follows a later rename.
    ...(opened !== undefined && level?.toLowerCase() === opened.toLowerCase() && { roast_level: ownRoastLevel(coffee) }),
    own_roast_level: ownRoastLevel(coffee),
    // FormData omits an unchecked checkbox entirely and represents a
    // checked one as the string "on" — convert back to the 0/1 integer
    // CoffeeForm's `checked={coffee?.decaf === 1}` comparison expects.
    // Presence of the key (regardless of its exact string value) means
    // it was checked when staged; absence means it was unchecked.
    decaf: pendingFields.decaf != null ? 1 : 0,
    // The Type select stages '1' (Blend) or '0'.
    blend: pendingFields.blend === '1' ? 1 : 0
  } as CoffeeRow;
}

// The coffee's level before any staged change (which overwrites roast_level): the picker keeps offering it.
export function ownRoastLevel(coffee: CoffeeRow | null): string | null {
  if (!coffee) return null;
  return 'own_roast_level' in coffee ? (coffee.own_roast_level as string | null) : coffee.roast_level;
}

// "Clone" = a pre-filled Add form for another identical bag. Only the
// fields describing the bag itself carry over — frozen dates, status and
// lifecycle dates, slug and id are per-bag, so the clone starts fresh
// (a new backlog coffee; createCoffee de-duplicates the slug).
export function clonePrefill(coffee: CoffeeRow): Partial<CoffeeRow> {
  const { roaster, coffee_name, origin, roast_level, roast_degrees, roast_shown, processing, amount_g, cost, roast_date, rest_days_low, rest_days_high, image_url, product_url, image_source_url, decaf, blend } = coffee;
  // A staged or typed pick replaces the level but not the stored number: the clone must not carry that one over.
  const exact = roast_level === ownRoastLevel(coffee) && { roast_degrees, roast_shown };
  return { roaster, coffee_name, origin, roast_level, ...exact, processing, amount_g, cost, roast_date, rest_days_low, rest_days_high, image_url, product_url, image_source_url, decaf, blend, ...Object.fromEntries(COFFEE_ORIGIN_FIELDS.map((f) => [f, coffee[f]])) };
}

// "Set as roaster default" is staged like any field (CoffeeForm's hidden
// set_roaster_default input), so a staged merge carries it; this reads it back.
export function stagedRoasterDefault(coffee: CoffeeRow | null): boolean {
  return coffee != null && 'set_roaster_default' in coffee && coffee.set_roaster_default === '1';
}

// An image Suggest pick stages the roaster's website as a hidden field
// (CoffeeForm), so a staged merge carries it; this reads it back.
export function stagedRoasterWebsite(coffee: CoffeeRow | null): string {
  return coffee != null && 'roaster_website' in coffee && typeof coffee.roaster_website === 'string' ? coffee.roaster_website : '';
}

// The rating inputs as staged (CoffeeForm posts rating, rating_comment and rating_scale only when changed), or null
// when neither is. Coffee rows never carry these keys themselves.
export function stagedRating(coffee: CoffeeRow | null): { value?: string; comment?: string; scale?: string } | null {
  const c = coffee as unknown as Record<string, string | undefined> | null;
  if (c?.rating === undefined && c?.rating_comment === undefined) return null;
  return { value: c.rating, comment: c.rating_comment, scale: c.rating_scale };
}
