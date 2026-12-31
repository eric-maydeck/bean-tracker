// The record behind Undo: one bq_batches row per BQ import and per batch of coffees created from beans.
import type { DatabaseSync } from 'node:sqlite';
import type { ImportAdded, ImportChanges } from './beanconqueror';
import { bagKey, unlinkBeanConquerorBean } from './beanConquerorLinks';
import { splitTools } from './brewGear';
import { deleteCoffee } from './coffees';
import { currentAccount, isOwner } from './db';
import { parseMethod } from './insights/facts';

// Why the zip wasn't kept for Export to BQ: it was older than the kept one, or writing it failed.
type NotKept = { olderExport?: true; keptFailed?: true };
export type ImportData = { added: ImportAdded; changes: ImportChanges } & NotKept;
// bagId: the bag each created coffee was made from, so Undo can tell it has been moved.
export type CoffeeData = { created: { coffeeId: number; bagId: string }[]; linked: { coffeeId: number; bagId: string }[] };

export const PERSON_MS = 7 * 86_400_000; // the person can undo the latest coffee batch
export const KEEP_MS = 180 * 86_400_000; // admins and the owner can undo any import

type Row = { id: number; at: number; actor: string | null; data: string; undone_at: number | null };

const insert = (db: DatabaseSync, kind: 'import' | 'coffees', data: unknown, actor: string | null, at: number) =>
  Number(db.prepare(`INSERT INTO bq_batches (at, kind, actor, data) VALUES (?, ?, ?, ?)`)
    .run(at, kind, actor, JSON.stringify(data)).lastInsertRowid);

export function recordImport(db: DatabaseSync, data: ImportData, actor: string | null, at = Date.now()): number {
  db.prepare(`DELETE FROM bq_batches WHERE at < ?`).run(at - KEEP_MS);
  return insert(db, 'import', data, actor, at);
}

export function recordCoffees(db: DatabaseSync, data: CoffeeData, at = Date.now()): number {
  return insert(db, 'coffees', data, null, at);
}

export function markImport(db: DatabaseSync, id: number, flag: keyof NotKept): void {
  db.prepare(`UPDATE bq_batches SET data = json_set(data, '$.' || ?, json('true')) WHERE id = ?`).run(flag, id);
}

const changesOf = (r: Row) => (JSON.parse(r.data) as ImportData).changes;

export function lastImport(db: DatabaseSync): ({ id: number; at: number; changes: ImportChanges } & NotKept) | null {
  const r = db.prepare(`SELECT * FROM bq_batches WHERE kind = 'import' AND undone_at IS NULL ORDER BY at DESC, id DESC LIMIT 1`)
    .get() as Row | undefined;
  if (!r) return null;
  const { changes, olderExport, keptFailed } = JSON.parse(r.data) as ImportData;
  return { id: r.id, at: r.at, changes, ...(olderExport && { olderExport }), ...(keptFailed && { keptFailed }) };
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

// Message is shown to the user as-is.
export class UndoError extends Error {}
const ALREADY = 'That was already undone.';
const TOO_LATE = 'It is too late to undo that.';

function transaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// An unknown id is a record that has expired.
function undoable(db: DatabaseSync, id: number, kind: 'import' | 'coffees'): Row {
  const r = db.prepare(`SELECT * FROM bq_batches WHERE id = ? AND kind = ?`).get(id, kind) as Row | undefined;
  if (!r) throw new UndoError(TOO_LATE);
  if (r.undone_at !== null) throw new UndoError(ALREADY);
  return r;
}

const markUndone = (db: DatabaseSync, id: number, now: number) => db.prepare(`UPDATE bq_batches SET undone_at = ? WHERE id = ?`).run(now, id);

// The stamp a batch's coffees were created with (bagBatch.ts). SQLite reuses a deleted coffee's id, so the id alone
// doesn't say the batch made it.
const stampOf = (batch: { at: number }) => new Date(batch.at).toISOString();

// `untouched`: nothing was saved on the coffee since it was created. Marks and old slugs don't move updated_at but
// would be deleted with the coffee.
function coffeeFacts(db: DatabaseSync, id: number) {
  return db.prepare(
    `SELECT c.created_at, (c.updated_at = c.created_at AND c.subscription_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM brew_now_marks x WHERE x.coffee_id = c.id)
       AND NOT EXISTS (SELECT 1 FROM slug_redirects x WHERE x.coffee_id = c.id)) AS untouched
     FROM coffees c WHERE c.id = ?`
  ).get(id) as { created_at: string; untouched: number } | undefined;
}

const coffeeOfBean = (db: DatabaseSync, beanId: string) =>
  (db.prepare(`SELECT coffee_id FROM beanconqueror_beans WHERE id = ?`).get(beanId) as { coffee_id: number | null } | undefined)?.coffee_id;

// Unlink first: it marks the bag reviewed, so it starts unticked.
function removeCoffee(db: DatabaseSync, id: number): void {
  unlinkBeanConquerorBean(db, id);
  deleteCoffee(db, id);
}

export function undoCoffees(db: DatabaseSync, batchId: number, now = Date.now()): { removed: number; unlinked: number; kept: number } {
  return transaction(db, () => {
    const batch = undoable(db, batchId, 'coffees');
    if (lastCoffeeBatch(db, now)?.id !== batchId) throw new UndoError(TOO_LATE);
    const data = JSON.parse(batch.data) as CoffeeData;
    const out = { removed: 0, unlinked: 0, kept: 0 };
    for (const { coffeeId, bagId } of data.created) {
      const c = coffeeFacts(db, coffeeId);
      if (c?.created_at !== stampOf(batch)) continue; // already deleted
      if (c.untouched && coffeeOfBean(db, bagId) === coffeeId) {
        removeCoffee(db, coffeeId);
        out.removed++;
      } else out.kept++;
    }
    for (const { coffeeId, bagId } of data.linked) {
      const at = coffeeOfBean(db, bagId);
      if (at == null) continue; // unlinked or gone since: nothing to undo
      // A coffee newer than the batch under the same id is another coffee.
      if (at === coffeeId && coffeeFacts(db, coffeeId)!.created_at <= stampOf(batch)) {
        unlinkBeanConquerorBean(db, coffeeId);
        out.unlinked++;
      } else out.kept++;
    }
    markUndone(db, batchId, now);
    return out;
  });
}

const coffeeBatches = (db: DatabaseSync) => db.prepare(`SELECT * FROM bq_batches WHERE kind = 'coffees'`).all() as Row[];

// Bags a later import added a bean or a brew to.
function bagsAddedToSince(db: DatabaseSync, importId: number): string[] {
  const later = (db.prepare(`SELECT * FROM bq_batches WHERE kind = 'import' AND id > ?`).all(importId) as Row[])
    .map((r) => (JSON.parse(r.data) as ImportData).added);
  return (db.prepare(
    `SELECT ${bagKey('b')} AS bag FROM beanconqueror_beans b WHERE b.id IN (SELECT value FROM json_each(?1))
     UNION SELECT ${bagKey('b')} FROM beanconqueror_brews r JOIN beanconqueror_beans b ON b.id = r.bean_id
       WHERE r.id IN (SELECT value FROM json_each(?2))`
  ).all(JSON.stringify(later.flatMap((a) => a.beans)), JSON.stringify(later.flatMap((a) => a.brews))) as { bag: string }[])
    .map((r) => r.bag);
}

// Every bag (bagKey) with a part this import added is kept or removed as a whole. `keptBags` also counts the coffees made
// from a removed bag that stay because the person moved or unlinked them.
function undoBags(db: DatabaseSync, row: Row, added: ImportAdded) {
  const since = stampOf(row);
  const beans = JSON.stringify(added.beans);
  // Coffees a batch made since the import, with the bag each was made from.
  const made = new Map<number, string>();
  for (const batch of coffeeBatches(db)) {
    if (stampOf(batch) < since) continue;
    for (const { coffeeId, bagId } of (JSON.parse(batch.data) as CoffeeData).created) {
      if (coffeeFacts(db, coffeeId)?.created_at === stampOf(batch)) made.set(coffeeId, bagId);
    }
  }
  const parts = db.prepare(
    `SELECT b.id, ${bagKey('b')} AS bag, b.coffee_id FROM beanconqueror_beans b WHERE b.id IN (SELECT value FROM json_each(?))`
  ).all(beans) as { id: string; bag: string; coffee_id: number | null }[];
  // A later import's parts and brews must survive, and so must any brew this one didn't add (its bean can't go).
  const grown = new Set(bagsAddedToSince(db, row.id));
  for (const r of db.prepare(
    `SELECT ${bagKey('b')} AS bag FROM beanconqueror_brews r JOIN beanconqueror_beans b ON b.id = r.bean_id
     WHERE b.id IN (SELECT value FROM json_each(?)) AND r.id NOT IN (SELECT value FROM json_each(?))`
  ).all(beans, JSON.stringify(added.brews)) as { bag: string }[]) grown.add(r.bag);
  // Decided before anything is deleted: removing a coffee unlinks its bag.
  const bagOf = db.prepare(`SELECT ${bagKey('b')} AS bag FROM beanconqueror_beans b WHERE b.id = ?`);
  const moved = new Map([...made].filter(([id, bagId]) => coffeeOfBean(db, bagId) !== id)
    .map(([id, bagId]) => [id, (bagOf.get(bagId) as { bag: string } | undefined)?.bag]));
  const kept: string[] = [];
  const keptCoffees = new Set<number>();
  const doomed: string[] = [];
  let coffees = 0;
  for (const [bag, mine] of Map.groupBy(parts, (p) => p.bag)) {
    let keep = grown.has(bag);
    const linked = [...new Set(mine.flatMap((p) => p.coffee_id ?? []))];
    const remove: number[] = [];
    for (const id of linked) {
      const c = coffeeFacts(db, id);
      if (!c || c.created_at < since) continue; // older than the import: only loses its link
      if (c.untouched && made.has(id) && !moved.has(id)) remove.push(id);
      else keep = true;
    }
    if (keep) {
      kept.push(bag);
      for (const id of linked) keptCoffees.add(id);
    } else {
      for (const id of remove) removeCoffee(db, id);
      coffees += remove.length;
      doomed.push(...mine.map((p) => p.id));
    }
  }
  const left = [...moved].filter(([id, bag]) => !keptCoffees.has(id) && !kept.includes(bag!) && parts.some((p) => p.bag === bag));
  return { kept, doomed, coffees, keptBags: kept.length + left.length };
}

// The added brews, except on kept bags. Uploaded flows (beanconqueror_brew_flows) stay: a later import of the brew
// finds its flow again by bc_uuid.
function deleteBrews(db: DatabaseSync, ids: number[], keptBags: string[]): number {
  const rows = db.prepare(
    `SELECT id, bc_uuid FROM beanconqueror_brews WHERE id IN (SELECT value FROM json_each(?))
     AND (bean_id IS NULL OR bean_id NOT IN
       (SELECT b.id FROM beanconqueror_beans b WHERE ${bagKey('b')} IN (SELECT value FROM json_each(?))))`
  ).all(JSON.stringify(ids), JSON.stringify(keptBags)) as { id: number; bc_uuid: string | null }[];
  const uuids = JSON.stringify(rows.flatMap((r) => r.bc_uuid ?? []));
  for (const t of ['beanconqueror_brew_tools WHERE brew_uuid', 'brew_pour_readings WHERE bc_uuid']) {
    db.prepare(`DELETE FROM ${t} IN (SELECT value FROM json_each(?))`).run(uuids);
  }
  const gone = JSON.stringify(rows.map((r) => r.id));
  // A brew-now mark goes back to waiting (brewNow/outcome.ts), so a later import of the brew links it again.
  db.prepare(`UPDATE brew_now_marks SET status = 'pending', brew_id = NULL WHERE brew_id IN (SELECT value FROM json_each(?))`).run(gone);
  db.prepare(`DELETE FROM beanconqueror_brews WHERE id IN (SELECT value FROM json_each(?))`).run(gone);
  return rows.length;
}

// Gear names the account saved something under, or marked no longer owned. The owner's gear cards are the shared ones, so
// theirs count too.
// ponytail: an admin undoing the owner's import from outside the owner's request misses the shared cards. Cards are
// keyed by name and outlive the row, so nothing typed is lost.
function usedGearNames(db: DatabaseSync): Set<string> {
  const e = currentAccount();
  const cards = e?.db === db && isOwner(e.id) ? 'gear_details' : 'main.gear_details';
  const rows = db.prepare(
    `SELECT name FROM ${cards}
     UNION SELECT name FROM gear_disowned
     UNION SELECT grinder FROM grinder_burr_sets UNION SELECT burrs FROM grinder_burr_sets
     UNION SELECT grinder FROM grinder_burr_defaults UNION SELECT burrs FROM grinder_burr_defaults
     UNION SELECT name FROM brewer_types UNION SELECT name FROM locked_drippers UNION SELECT name FROM tool_kinds
     UNION SELECT j.value FROM recipes, json_each(recipes.definition, '$.drippers') j
     UNION SELECT grinder FROM brew_now_marks UNION SELECT dripper FROM brew_now_marks UNION SELECT filter FROM brew_now_marks
     UNION SELECT burrs FROM brew_now_marks`
  ).all() as { name: string | null }[];
  return new Set(rows.flatMap((r) => r.name?.trim() ?? []));
}

// Added methods, grinders and waters that no remaining brew or saved setting uses.
function deleteGear(db: DatabaseSync, added: ImportAdded): { keptGear: number; removedGear: number } {
  const used = usedGearNames(db);
  let kept = 0;
  let removed = 0;
  const sweep = (table: string, brewColumn: string, ids: string[], saved: (row: Record<string, string | null>) => boolean) => {
    const rows = db.prepare(
      `SELECT t.*, EXISTS (SELECT 1 FROM beanconqueror_brews r WHERE r.${brewColumn} = t.id) AS brewed
       FROM ${table} t WHERE t.id IN (SELECT value FROM json_each(?))`
    ).all(JSON.stringify(ids)) as Record<string, string | null>[];
    for (const row of rows) {
      if (row.brewed || saved(row)) {
        kept++;
        continue;
      }
      if (table === 'beanconqueror_methods') db.prepare(`DELETE FROM beanconqueror_method_tools WHERE method_id = ?`).run(row.id);
      db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(row.id);
      removed++;
    }
  };
  const named = (...names: (string | null)[]) => names.some((n) => n !== null && used.has(n.trim()));
  sweep('beanconqueror_methods', 'preparation_id', added.methods, (m) => {
    const { dripper, filter } = parseMethod(m.name, m.preparation_tools);
    const tools = db.prepare(`SELECT name FROM beanconqueror_method_tools WHERE method_id = ?`).all(m.id) as { name: string }[];
    return named(m.name, dripper, filter, ...tools.flatMap((t) => splitTools(t.name)));
  });
  sweep('beanconqueror_grinders', 'mill_id', added.grinders, (g) => named(g.name));
  sweep('beanconqueror_waters', 'water_id', added.waters, (w) => w.warning_accepted !== null || named(w.name));
  return { keptGear: kept, removedGear: removed };
}

// A coffee batch with no coffee and no link left has nothing to undo.
function closeEmptyBatches(db: DatabaseSync, now: number): void {
  for (const batch of coffeeBatches(db)) {
    if (batch.undone_at !== null) continue;
    const { created, linked } = JSON.parse(batch.data) as CoffeeData;
    const left = created.some((x) => coffeeFacts(db, x.coffeeId)?.created_at === stampOf(batch))
      || linked.some((l) => coffeeOfBean(db, l.bagId) === l.coffeeId);
    if (!left) markUndone(db, batch.id, now);
  }
}

// Removes what the import added; rows it only updated stay.
export function undoImport(
  db: DatabaseSync, importId: number, now = Date.now()
): { beans: number; brews: number; coffees: number; keptBags: number; keptGear: number; removedGear: number } {
  return transaction(db, () => {
    const row = undoable(db, importId, 'import');
    if (now - row.at > KEEP_MS) throw new UndoError(TOO_LATE);
    const { added } = JSON.parse(row.data) as ImportData;
    const bags = undoBags(db, row, added);
    const brews = deleteBrews(db, added.brews, bags.kept);
    const beans = JSON.stringify(bags.doomed);
    db.prepare(`DELETE FROM beanconqueror_bean_origins WHERE bean_id IN (SELECT value FROM json_each(?))`).run(beans);
    db.prepare(`DELETE FROM beanconqueror_beans WHERE id IN (SELECT value FROM json_each(?))`).run(beans);
    const gear = deleteGear(db, added);
    closeEmptyBatches(db, now);
    markUndone(db, importId, now);
    return { beans: bags.doomed.length, brews, coffees: bags.coffees, keptBags: bags.keptBags, ...gear };
  });
}
