import { parseRules } from './rules';
import type { PickRules } from './types';

export type Profiles<R = PickRules> = Record<string, R>;

export const MAX_NAME = 40;

/** A profile name: trimmed, 1 to 40 characters. Returns the trimmed name, or null when it is not allowed. */
export function cleanName(raw: string): string | null {
  const n = raw.trim();
  return n.length >= 1 && n.length <= MAX_NAME && n !== '__proto__' ? n : null; // '__proto__' would set the map's prototype, not a key
}

/**
 * Stored profiles (never throws). With no profiles stored yet, the old single saved copy becomes a profile
 * named "Saved"; once `pick.profiles` exists the old copy is ignored. `parse` reads each entry: coffee rules unless given.
 */
export function parseProfiles<R = PickRules>(raw: unknown, legacySaved: unknown = null, parse = parseRules as (rules: unknown) => R): Profiles<R> {
  if (raw === null || raw === undefined) return legacySaved == null ? {} : { Saved: parse(legacySaved) };
  if (typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Profiles<R> = {};
  for (const [name, rules] of Object.entries(raw)) {
    const n = cleanName(name);
    if (n === name) out[n] = parse(rules);
  }
  return out;
}

/**
 * The profile that was selected last time, kept while it still exists (not renamed or deleted), even when the restored rules
 * have unsaved edits on top of it (Save and Revert stay available). Anything else, garbage included, is no selection.
 */
export function restoreSelected(stored: unknown, profiles: Record<string, unknown>): string {
  return typeof stored === 'string' && Object.hasOwn(profiles, stored) ? stored : '';
}
