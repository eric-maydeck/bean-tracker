import type { DatabaseSync } from 'node:sqlite';
import { parseBrewerRules, type BrewerRules } from '#lib/pick/brewers.ts';
import { cleanName, parseProfiles } from '#lib/pick/profiles.ts';
import type { Kind, PickRules } from '#lib/pick/types.ts';
import { getUserKv } from './userKv.ts';

/** The stored brewer profiles (never throws): parseProfiles, with brewer rules. */
export function getBrewerProfiles(db: DatabaseSync, ownerId: string): Record<string, BrewerRules> {
  const raw = getUserKv(db, ownerId, 'pick.brewer.profiles');
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter(([name]) => cleanName(name) === name).map(([name, rules]) => [name, parseBrewerRules(rules)]));
}

/**
 * One saved rules profile of `ownerId` by name (a shared link), or null. Exact name first; failing that, a case-insensitive
 * match when exactly one profile fits. Only that profile's rules leave here, never the map, the last-used rules or today's state.
 */
type Shared<R> = { name: string; rules: R } | null;
export function getSharedProfile(db: DatabaseSync, ownerId: string, name: string, kind?: 'coffee'): Shared<PickRules>;
export function getSharedProfile(db: DatabaseSync, ownerId: string, name: string, kind: Kind): Shared<PickRules | BrewerRules>;
export function getSharedProfile(db: DatabaseSync, ownerId: string, name: string, kind: Kind = 'coffee'): Shared<PickRules | BrewerRules> {
  const profiles: Record<string, PickRules | BrewerRules> = kind === 'brewer'
    ? getBrewerProfiles(db, ownerId)
    : parseProfiles(getUserKv(db, ownerId, 'pick.profiles'), getUserKv(db, ownerId, 'pick.rules.saved'));
  if (Object.hasOwn(profiles, name)) return { name, rules: profiles[name] };
  const hits = Object.keys(profiles).filter((n) => n.toLowerCase() === name.toLowerCase());
  return hits.length === 1 ? { name: hits[0], rules: profiles[hits[0]] } : null;
}
