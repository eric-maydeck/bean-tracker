import type { DatabaseSync } from 'node:sqlite';
import { getUserKv, setUserKv } from './userKv';
import { parseRules } from '#lib/pick/rules.ts';
import { cleanName, parseProfiles } from '#lib/pick/profiles.ts';

export type PickConflict = { kind: 'pick'; name: string };

/** Save Pick for me rules as a named profile in the visitor's account, minus the parts tied to the source's coffee ids (#231). */
export function savePickRules(db: DatabaseSync, rules: unknown, name: string, replace: boolean): { ok: true; name: string } | { conflict: PickConflict } | { error: string } {
  if (typeof rules !== 'object' || rules === null || (rules as { v?: unknown }).v !== 1) return { error: 'Bad rules' };
  const n = typeof name === 'string' ? cleanName(name) : null;
  if (!n) return { error: 'Bad name' };
  const r = parseRules(rules);
  const clean = { ...r, excluded: [], critSuccess: [], critFail: [], critSuccessMode: 'spot' as const, critFailMode: 'spot' as const };
  const profiles = parseProfiles(getUserKv(db, 'admin', 'pick.profiles'));
  if (Object.hasOwn(profiles, n) && !replace) return { conflict: { kind: 'pick', name: n } };
  setUserKv(db, 'admin', 'pick.profiles', { ...profiles, [n]: clean });
  return { ok: true, name: n };
}
