import type { DatabaseSync } from 'node:sqlite';
import { legacyTarget } from './accountRoute.ts';
import { getSetting, setSetting } from './sharedDb.ts';

/** Once: moves stored share links (`short_links.url`) from old root paths to /users/<owner>/…. Returns rows changed. */
export function rewriteStoredPaths(shared: DatabaseSync, owner: string): number {
  if (getSetting(shared, 'paths_rewritten')) return 0;
  const rows = shared.prepare('SELECT code, url FROM short_links').all() as { code: string; url: string }[];
  const update = shared.prepare('UPDATE short_links SET url = ? WHERE code = ?');
  let changed = 0;
  for (const { code, url } of rows) {
    const q = url.indexOf('?');
    const target = legacyTarget(q < 0 ? url : url.slice(0, q), q < 0 ? '' : url.slice(q), owner);
    if (target) {
      update.run(target, code);
      changed++;
    }
  }
  setSetting(shared, 'paths_rewritten', '1');
  return changed;
}
