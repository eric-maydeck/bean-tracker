import type { DatabaseSync } from 'node:sqlite';
import { legacyTarget } from './accountRoute.ts';
import { ownerUsername } from './accounts.ts';
import { getSetting, setSetting } from './sharedDb.ts';

/** Once: moves stored share links (`short_links.url`) from old root paths to /users/<owner>/…. Returns rows changed. */
export function rewriteStoredPaths(shared: DatabaseSync, owner: string): number {
  if (getSetting(shared, 'paths_rewritten')) return 0;
  const rows = shared.prepare('SELECT code, url FROM short_links').all() as { code: string; url: string }[];
  const taken = new Set(rows.map((r) => r.url));
  const update = shared.prepare('UPDATE short_links SET url = ? WHERE code = ?');
  let changed = 0;
  shared.exec('BEGIN');
  try {
    for (const { code, url } of rows) {
      const q = url.indexOf('?');
      const target = legacyTarget(q < 0 ? url : url.slice(0, q), q < 0 ? '' : url.slice(q), owner);
      // url is UNIQUE: when the new form already exists, the old row stays (the legacy redirect still serves it).
      if (!target || taken.has(target)) continue;
      update.run(target, code);
      taken.add(target);
      changed++;
    }
    shared.exec('COMMIT');
  } catch (e) {
    shared.exec('ROLLBACK');
    throw e;
  }
  setSetting(shared, 'paths_rewritten', '1');
  return changed;
}

/** Boot step: never throws (no owner row, bad row), so it can't stop the app starting. */
export function rewriteStoredPathsAtBoot(shared: DatabaseSync): void {
  try {
    rewriteStoredPaths(shared, ownerUsername(shared));
  } catch (e) {
    console.error('stored path rewrite skipped', e);
  }
}
