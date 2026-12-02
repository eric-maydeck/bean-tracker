import type { DatabaseSync } from 'node:sqlite';

// "Hide cost data" (settings 3.3): a parent switch and two children, in app_meta as '1'/'0'.
export type CostHiding = { all: boolean; backlog: boolean; stats: boolean };

const KEYS = { all: 'hide_costs', backlog: 'hide_costs_backlog', stats: 'hide_costs_stats' } as const;

const read = (db: DatabaseSync, key: string): boolean =>
  (db.prepare(`SELECT value FROM app_meta WHERE key = ?`).get(key) as { value: string } | undefined)?.value === '1';

// What was saved, children included while the parent is off.
export function getCostHiding(db: DatabaseSync): CostHiding {
  return { all: read(db, KEYS.all), backlog: read(db, KEYS.backlog), stats: read(db, KEYS.stats) };
}

export function setCostHiding(db: DatabaseSync, v: CostHiding): void {
  const put = db.prepare(
    `INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  );
  for (const k of Object.keys(KEYS) as (keyof CostHiding)[]) put.run(KEYS[k], v[k] ? '1' : '0');
}

// What pages act on: a child counts only while the parent is on.
export function hiddenCosts(db: DatabaseSync): { backlog: boolean; stats: boolean } {
  const v = getCostHiding(db);
  return { backlog: v.all && v.backlog, stats: v.all && v.stats };
}

// A coffee row for a page while backlog costs are hidden: no cost/g ever; the bag cost only for the account itself, whose
// edit form posts it back (a blanked input would wipe the stored cost). Visitors get neither.
export function withoutCoffeeCosts<T extends { cost: number | null; cost_per_gram: number | null }>(c: T, forEditor: boolean): T {
  return { ...c, cost: forEditor ? c.cost : null, cost_per_gram: null };
}
