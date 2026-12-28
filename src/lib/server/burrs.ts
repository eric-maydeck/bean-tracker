// A grinder's burr sets and dated default, keyed by its raw BQ name. `db` is always the account db, never shared.db.
import type { DatabaseSync } from 'node:sqlite';
import { defaultOn, tidy, withoutSet, type BurrDefault, type GrinderBurrs } from '#lib/burrHistory.ts';
import { splitTools } from './brewGear.ts';

const rowsOf = (db: DatabaseSync, grinder: string) => ({
  sets: db.prepare(`SELECT burrs FROM grinder_burr_sets WHERE grinder = ? ORDER BY rowid`).all(grinder) as { burrs: string }[],
  history: db.prepare(`SELECT from_date, burrs, saved_at FROM grinder_burr_defaults WHERE grinder = ? ORDER BY from_date`)
    .all(grinder) as { from_date: string; burrs: string | null; saved_at: string }[]
});

// What is saved, without the sets only ticked on brews.
function loadSaved(db: DatabaseSync): Map<string, GrinderBurrs> {
  const names = db.prepare(`SELECT grinder FROM grinder_burr_sets UNION SELECT grinder FROM grinder_burr_defaults`).all() as { grinder: string }[];
  return new Map(names.map(({ grinder }) => {
    const rows = rowsOf(db, grinder);
    const history = rows.history.map((r): BurrDefault => ({ burrs: r.burrs, from: r.from_date || null }));
    return [grinder, { sets: rows.sets.map((r) => r.burrs), history: tidy(history) }];
  }));
}

export function loadGrinderBurrs(db: DatabaseSync): Map<string, GrinderBurrs & { ticked: string[] }> {
  const out = new Map([...loadSaved(db)].map(([name, g]) => [name, { ...g, ticked: [] as string[] }]));
  const rows = db.prepare(
    `SELECT DISTINCT g.name AS grinder, t.name AS tool FROM beanconqueror_brews b
     JOIN beanconqueror_grinders g ON g.id = b.mill_id
     JOIN beanconqueror_brew_tools bt ON bt.brew_uuid = b.bc_uuid
     JOIN beanconqueror_method_tools t ON t.uuid = bt.tool_uuid
     WHERE g.name IS NOT NULL`
  ).all() as { grinder: string; tool: string }[];
  const burrs = new Set((db.prepare(`SELECT name FROM tool_kinds WHERE kind = 'burrs'`).all() as { name: string }[]).map((r) => r.name));
  for (const r of rows) for (const name of splitTools(r.tool)) {
    if (!burrs.has(name)) continue;
    const g = out.get(r.grinder) ?? { sets: [], history: [], ticked: [] };
    out.set(r.grinder, g);
    if (!g.ticked.includes(name)) g.ticked.push(name);
  }
  for (const g of out.values()) {
    g.ticked.sort();
    g.sets.push(...g.ticked.filter((n) => !g.sets.includes(n)));
  }
  return out;
}

// A brew's burrs: the sets ticked on it, else the grinder's default on its local date. Empty = stock, or no grinder.
export function brewBurrs(ticked: readonly string[], grinder: string | null, localDate: string, all: Map<string, GrinderBurrs>): string[] {
  if (ticked.length) return [...ticked];
  const burrs = grinder === null ? null : defaultOn(all.get(grinder)?.history ?? [], localDate);
  return burrs === null ? [] : [burrs];
}

const setName = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s.length >= 1 && s.length <= 200 ? s : null;
};
// A real calendar day: 2026-02-30 would roll over to March and no longer match.
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d);

export function parseGrinderBurrs(raw: unknown, today: string): GrinderBurrs | { error: string } {
  const bad = { error: "Couldn't read the burr sets" };
  const { sets: rawSets, history: rawHistory } = (raw ?? {}) as { sets?: unknown; history?: unknown };
  if (!Array.isArray(rawSets) || !Array.isArray(rawHistory)) return bad;
  const names = rawSets.map(setName);
  if (names.includes(null)) return bad;
  const sets = [...new Set(names as string[])];
  const history: BurrDefault[] = [];
  for (const e of rawHistory as unknown[]) {
    const { burrs, from } = (e ?? {}) as { burrs?: unknown; from?: unknown };
    const name = burrs === null ? null : setName(burrs);
    if ((burrs !== null && name === null) || (from !== null && typeof from !== 'string')) return bad;
    history.push({ burrs: name, from });
  }
  if (history.some((e) => e.from !== null && !isDay(e.from))) return { error: 'Default needs a real date' };
  if (history.some((e) => e.from !== null && e.from > today)) return { error: "Default can't start in the future" };
  if (new Set(history.map((e) => e.from)).size < history.length) return { error: 'Two defaults start on the same day' };
  if (history.some((e) => e.burrs !== null && !sets.includes(e.burrs))) return { error: "The default isn't one of this grinder's burr sets" };
  return { sets, history: tidy(history) };
}

// Replaces that grinder's rows; the caller owns the transaction. Writes nothing when nothing changed (facts_version).
export function saveGrinderBurrs(db: DatabaseSync, grinder: string, g: GrinderBurrs, now = new Date()): void {
  const old = rowsOf(db, grinder);
  const next = g.history.map((e) => ({ from_date: e.from ?? '', burrs: e.burrs }));
  const same = JSON.stringify([old.sets.map((r) => r.burrs), old.history.map((r) => [r.from_date, r.burrs])])
    === JSON.stringify([g.sets, next.map((r) => [r.from_date, r.burrs])]);
  if (same) return;
  db.prepare(`DELETE FROM grinder_burr_sets WHERE grinder = ?`).run(grinder);
  db.prepare(`DELETE FROM grinder_burr_defaults WHERE grinder = ?`).run(grinder);
  const addSet = db.prepare(`INSERT INTO grinder_burr_sets (grinder, burrs) VALUES (?, ?)`);
  for (const s of g.sets) addSet.run(grinder, s);
  const addDefault = db.prepare(`INSERT INTO grinder_burr_defaults (grinder, from_date, burrs, saved_at) VALUES (?, ?, ?, ?)`);
  for (const e of next) {
    const kept = old.history.find((r) => r.from_date === e.from_date && r.burrs === e.burrs);
    addDefault.run(grinder, e.from_date, e.burrs, kept?.saved_at ?? now.toISOString());
  }
}

// Takes a set off every grinder that has it saved; returns what those grinders had, for Undo.
export function dropBurrSet(db: DatabaseSync, name: string): Record<string, GrinderBurrs> {
  const had = [...loadSaved(db)].filter(([, g]) => g.sets.includes(name) || g.history.some((e) => e.burrs === name));
  for (const [grinder, g] of had) saveGrinderBurrs(db, grinder, withoutSet(g, name));
  return Object.fromEntries(had);
}
