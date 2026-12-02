// One-off (#186): the owner's "OXO Rapid Brewer" brews soup. The old name rule is gone from the code; set the brew type for that brewer instead.
// npx vite-node --config scripts/vite-node.config.mjs scripts/fixes/2026-12-01-soup-brewer.ts   (runs as the owner on $DATA_DIR; writes the owner's account db only)
// Brew type is per person (brewer_types in the account db). Never overwrites an existing row, so a rerun changes nothing.
import type { DatabaseSync } from 'node:sqlite';
import { getDb, withOwner } from '../../src/lib/server/db.ts';
import { loadBrewTypeOverrides, loadToolKinds, readGear, setBrewerType, splitTools } from '../../src/lib/server/brewGear.ts';

export function soupBrewer(db: DatabaseSync): string[] {
  const kinds = loadToolKinds(db);
  const have = loadBrewTypeOverrides(db);
  const brewers = new Set<string>();
  for (const m of db.prepare(`SELECT name, (SELECT group_concat(t.name, char(31)) FROM beanconqueror_method_tools t WHERE t.method_id = m.id) AS mtools FROM beanconqueror_methods m`).all() as { name: string | null; mtools: string | null }[]) {
    const dripper = readGear(m.name, splitTools(m.mtools), [], kinds, null).dripper;
    if (dripper && /oxo rapid brewer|\borb\b/i.test(dripper) && !have.has(dripper)) brewers.add(dripper);
  }
  for (const name of brewers) setBrewerType(db, name, 'soup');
  return [...brewers].map((n) => `${n}: brew type Soup`);
}

if (process.argv[1]?.endsWith('2026-12-01-soup-brewer.ts')) {
  for (const l of withOwner(() => soupBrewer(getDb()))) console.log(`  ${l}`);
}
