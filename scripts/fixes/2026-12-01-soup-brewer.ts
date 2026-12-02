// One-off (#186): the owner's "OXO Rapid Brewer" brews soup. The old name rule is gone from the code; set the brew type for that brewer instead.
// npx vite-node --config scripts/vite-node.config.mjs scripts/fixes/2026-12-01-soup-brewer.ts   (runs as the owner on $DATA_DIR; writes the owner's account db only)
// Brew type is per person (brewer_types in the account db). Never overwrites an existing row, so a rerun changes nothing.
import type { DatabaseSync } from 'node:sqlite';
import { getDb, withOwner } from '../../src/lib/server/db.ts';
import { gearOfRow, loadBrewTypeOverrides, loadToolKinds, setBrewerType, toolColumns } from '../../src/lib/server/brewGear.ts';

// Brewers are found per brew the way the readers do (gearOfRow), so the name written is the one loadFacts looks up.
// Readings stored while the brewer resolved to espresso are deleted; the app re-reads stale rows on boot.
export function soupBrewer(db: DatabaseSync): string[] {
  const kinds = loadToolKinds(db);
  const have = loadBrewTypeOverrides(db);
  const rows = (db.prepare(`SELECT b.bc_uuid, m.name method, m.preparation_tools tools, ${toolColumns()}
    FROM beanconqueror_brews b LEFT JOIN beanconqueror_methods m ON m.id = b.preparation_id`).all() as
    { bc_uuid: string; method: string | null; tools: string | null; ticked: string | null; mtools: string | null }[])
    .map((r) => ({ uuid: r.bc_uuid, dripper: gearOfRow(r, kinds).dripper }));
  const brewers = new Set(rows.flatMap((r) => (r.dripper && /oxo rapid brewer|\borb\b/i.test(r.dripper) && !have.has(r.dripper) ? [r.dripper] : [])));
  const del = db.prepare(`DELETE FROM brew_pour_readings WHERE bc_uuid = ?`);
  for (const name of brewers) setBrewerType(db, name, 'soup');
  for (const r of rows) if (r.dripper && brewers.has(r.dripper)) del.run(r.uuid);
  return [...brewers].map((n) => `${n}: brew type Soup`);
}

// vite-node drops the script path from process.argv, so run whenever the tests aren't the importer.
// ponytail: the CLI entry is checked by the prod-copy run (README), not a test.
if (!process.env.VITEST) {
  const done = withOwner(() => soupBrewer(getDb()));
  console.log(done.length ? done.map((l) => `  ${l}`).join('\n') : '  nothing to change');
}
