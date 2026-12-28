// The record behind Undo: one bq_batches row per BQ import and per batch of coffees created from beans.
import type { DatabaseSync } from 'node:sqlite';
import type { ImportAdded, ImportChanges } from './beanconqueror';

export type ImportData = { added: ImportAdded; changes: ImportChanges };
export type CoffeeData = { created: number[]; linked: { coffeeId: number; bagId: string }[] };

export const PERSON_MS = 7 * 86_400_000; // the person can undo the latest coffee batch
export const KEEP_MS = 180 * 86_400_000; // admins and the owner can undo any import

type Row = { id: number; at: number; actor: string | null; data: string; undone_at: number | null };

const insert = (db: DatabaseSync, kind: 'import' | 'coffees', data: unknown, actor: string | null, importId: number | null, at: number) =>
  Number(db.prepare(`INSERT INTO bq_batches (at, kind, actor, import_id, data) VALUES (?, ?, ?, ?, ?)`)
    .run(at, kind, actor, importId, JSON.stringify(data)).lastInsertRowid);

export function recordImport(db: DatabaseSync, data: ImportData, actor: string | null, at = Date.now()): number {
  db.prepare(`DELETE FROM bq_batches WHERE at < ?`).run(at - KEEP_MS);
  return insert(db, 'import', data, actor, null, at);
}

export function recordCoffees(db: DatabaseSync, data: CoffeeData, importId: number | null, at = Date.now()): number {
  return insert(db, 'coffees', data, null, importId, at);
}

const changesOf = (r: Row) => (JSON.parse(r.data) as ImportData).changes;

export function lastImport(db: DatabaseSync): { id: number; at: number; changes: ImportChanges } | null {
  const r = db.prepare(`SELECT * FROM bq_batches WHERE kind = 'import' AND undone_at IS NULL ORDER BY at DESC, id DESC LIMIT 1`)
    .get() as Row | undefined;
  return r ? { id: r.id, at: r.at, changes: changesOf(r) } : null;
}

// Only the newest coffee batch: once it's undone, an older one doesn't come back.
export function lastCoffeeBatch(db: DatabaseSync, now = Date.now()): { id: number; at: number; created: number; linked: number } | null {
  const r = db.prepare(`SELECT * FROM bq_batches WHERE kind = 'coffees' ORDER BY at DESC, id DESC LIMIT 1`).get() as Row | undefined;
  if (!r || r.undone_at !== null || now - r.at > PERSON_MS) return null;
  const data = JSON.parse(r.data) as CoffeeData;
  return { id: r.id, at: r.at, created: data.created.length, linked: data.linked.length };
}

export function listImports(db: DatabaseSync, now = Date.now()): { id: number; at: number; actor: string | null; changes: ImportChanges }[] {
  const rows = db.prepare(`SELECT * FROM bq_batches WHERE kind = 'import' AND undone_at IS NULL AND at >= ? ORDER BY at DESC, id DESC`)
    .all(now - KEEP_MS) as Row[];
  return rows.map((r) => ({ id: r.id, at: r.at, actor: r.actor, changes: changesOf(r) }));
}
