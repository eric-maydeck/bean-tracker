import type { DatabaseSync } from 'node:sqlite';
import { getUserKv, setUserKv } from './userKv';
import { parseRules } from '#lib/pick/rules.ts';
import { cleanName, parseProfiles } from '#lib/pick/profiles.ts';
import { parseBrewerRules } from '#lib/pick/brewers.ts';
import type { Kind } from '#lib/pick/types.ts';
import { getBrewerProfiles } from './pickShared.ts';

export type PickConflict = { kind: 'pick'; name: string };

/** Save Pick for me rules as a named profile in the visitor's account, minus the parts tied to the source's coffee or brewer ids (#231). */
export function savePickRules(db: DatabaseSync, rules: unknown, name: string, replace: boolean, kind: Kind = 'coffee'): { ok: true; name: string } | { conflict: PickConflict } | { error: string } {
  if (typeof rules !== 'object' || rules === null || (rules as { v?: unknown }).v !== 1) return { error: 'Bad rules' };
  const n = typeof name === 'string' ? cleanName(name) : null;
  if (!n) return { error: 'Bad name' };
  const noCrits = { critSuccess: [], critFail: [], critSuccessMode: 'spot' as const, critFailMode: 'spot' as const };
  let key = 'pick.profiles', clean: object, profiles: object;
  if (kind === 'brewer') {
    const r = parseBrewerRules(rules);
    key = 'pick.brewer.profiles';
    clean = { ...r, ...noCrits, specific: [], mode: r.mode === 'specific' ? 'all' : r.mode }; // an empty Specific list would play nothing
    profiles = getBrewerProfiles(db, 'admin');
  } else {
    clean = { ...parseRules(rules), ...noCrits, excluded: [] };
    profiles = parseProfiles(getUserKv(db, 'admin', key));
  }
  if (Object.hasOwn(profiles, n) && !replace) return { conflict: { kind: 'pick', name: n } };
  setUserKv(db, 'admin', key, { ...profiles, [n]: clean });
  return { ok: true, name: n };
}
