// One-off (#186): the owner's "OXO Rapid Brewer" brews soup. The old name rule is gone from the code; set the brew type on its dripper card instead.
// npx vite-node --config scripts/vite-node.config.mjs scripts/fixes/2026-12-01-soup-brewer.ts   (runs as the owner on $DATA_DIR)
// Creates the card if missing, keeps its other fields, never overwrites an explicit brewType, so a rerun changes nothing.
import type { DatabaseSync } from 'node:sqlite';
import { curationDb, getDb, withOwner } from '../../src/lib/server/db.ts';
import { loadToolKinds, readGear, splitTools } from '../../src/lib/server/brewGear.ts';

// cards: the connection that holds the gear_details cards (shared.db for the owner); default db.
export function soupBrewer(db: DatabaseSync, cards: DatabaseSync = db): string[] {
  const kinds = loadToolKinds(db);
  const brewers = new Set<string>();
  for (const m of db.prepare(`SELECT name, (SELECT group_concat(t.name, char(31)) FROM beanconqueror_method_tools t WHERE t.method_id = m.id) AS mtools FROM beanconqueror_methods m`).all() as { name: string | null; mtools: string | null }[]) {
    const dripper = readGear(m.name, splitTools(m.mtools), [], kinds, null).dripper;
    if (dripper && /oxo rapid brewer|\borb\b/i.test(dripper)) brewers.add(dripper);
  }
  const out: string[] = [];
  // Read through the view first (reading holds a lock on shared.db that would block the shared write), then write in one transaction.
  const todo = [...brewers].flatMap((name) => {
    const row = db.prepare(`SELECT fields FROM gear_details WHERE kind = 'dripper' AND name = ?`).get(name) as { fields: string } | undefined;
    const fields = JSON.parse(row?.fields || '{}') as { brewType?: unknown };
    return fields.brewType ? [] : [{ name, exists: !!row, json: JSON.stringify({ ...fields, brewType: 'Soup' }) }];
  });
  cards.exec('BEGIN');
  try {
    const now = new Date().toISOString();
    for (const t of todo) {
      if (t.exists) cards.prepare(`UPDATE main.gear_details SET fields = ?, updated_at = ? WHERE kind = 'dripper' AND name = ?`).run(t.json, now, t.name);
      else cards.prepare(`INSERT INTO main.gear_details (kind, name, fields, created_at, updated_at) VALUES ('dripper', ?, ?, ?, ?)`).run(t.name, t.json, now, now);
      out.push(`${t.name}: brew type Soup`);
    }
    cards.exec('COMMIT');
  } catch (e) {
    cards.exec('ROLLBACK');
    throw e;
  }
  return out;
}

if (process.argv[1]?.endsWith('2026-12-01-soup-brewer.ts')) {
  for (const l of withOwner(() => soupBrewer(getDb(), curationDb()))) console.log(`  ${l}`);
}
