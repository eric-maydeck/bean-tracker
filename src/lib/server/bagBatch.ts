// Turn chosen BQ bags into coffees and links, all or nothing: the review page's submit and automatic mode.
import type { DatabaseSync } from 'node:sqlite';
import { classifyBags } from '../bagMatch.ts';
import { bagContext, bagToCoffee, loadBags, type Stage } from './bagCoffee';
import { countUnmatchedBeanConquerorBeans, fillBlankCoffeeFields } from './beanconqueror';
import { BeanLinkError, linkBeanConquerorBean } from './beanConquerorLinks';
import { createCoffee, getDistinctFieldValues, getMatchCoffees } from './coffees';
import { recordCoffees, type CoffeeData } from './importBatches';
import { normalizeRoaster } from './productFill';

export type BagRow = { bagId: string; stage?: Stage; coffeeId?: number; roaster?: string; gift?: boolean }; // stage or coffeeId

// Message is shown to the user as-is.
export class BagBatchError extends Error {}

const STAGES: unknown[] = ['backlog', 'open', 'archive'] satisfies Stage[];

export function parseBagRows(raw: unknown): BagRow[] {
  const bad = () => new BagBatchError('That list of bags could not be read');
  if (!Array.isArray(raw)) throw bad();
  return raw.map((r: unknown) => {
    const { bagId, stage, coffeeId, roaster, gift } = (r ?? {}) as Record<string, unknown>;
    if (
      typeof bagId !== 'string' || !bagId ||
      (stage === undefined) === (coffeeId === undefined) ||
      (stage !== undefined && !STAGES.includes(stage)) ||
      (coffeeId !== undefined && !(Number.isInteger(coffeeId) && (coffeeId as number) > 0)) ||
      (roaster !== undefined && typeof roaster !== 'string') ||
      (gift !== undefined && typeof gift !== 'boolean')
    ) throw bad();
    return JSON.parse(JSON.stringify({ bagId, stage, coffeeId, roaster, gift })) as BagRow; // drops the absent keys
  });
}

// The account's spelling of a roaster, else the first one this batch used.
function roasterSpeller(db: DatabaseSync): (typed: string) => string {
  // normalizeRoaster keeps only a-z: a name in another script is compared as typed.
  const key = (name: string) => (/[^\P{L}\p{Script=Latin}]/u.test(name) ? '' : normalizeRoaster(name)) || `=${name.trim().toLowerCase()}`;
  const exact = new Set(getDistinctFieldValues(db, 'roaster'));
  const byKey = new Map<string, string>();
  const add = (name: string) => {
    exact.add(name);
    if (!byKey.has(key(name))) byKey.set(key(name), name);
  };
  for (const name of exact) add(name);
  return (typed) => {
    if (exact.has(typed)) return typed;
    const known = byKey.get(key(typed));
    if (known !== undefined) return known;
    add(typed);
    return typed;
  };
}

// Every bag still waiting has now been listed once, so it starts unticked next time.
function markReviewed(db: DatabaseSync, now: string, usedCoffeeIds: number[] = []): void {
  db.prepare(
    `UPDATE beanconqueror_beans SET reviewed_at = ?
     WHERE (coffee_id IS NULL AND dismissed_at IS NULL) OR coffee_id IN (SELECT value FROM json_each(?))`
  ).run(now, JSON.stringify(usedCoffeeIds));
}

function write(db: DatabaseSync, rows: BagRow[], importId: number | null) {
  // One instant for the coffees and the batch: Undo knows the batch's coffees by it.
  const now = new Date().toISOString();
  const ctx = bagContext(db);
  const spell = roasterSpeller(db);
  const data: CoffeeData = { created: [], linked: [] };
  const usedBags = new Set<unknown>();
  const usedCoffees = new Set<number>();
  for (const row of rows) {
    const bag = ctx.bags.get(row.bagId);
    if (!bag) {
      const gone = db.prepare(`SELECT name, coffee_id FROM beanconqueror_beans WHERE id = ?`).get(row.bagId) as
        | { name: string; coffee_id: number | null }
        | undefined;
      if (!gone) throw new BagBatchError('A bag in the list no longer exists');
      throw new BagBatchError(`${gone.name}: ${gone.coffee_id === null ? 'it was dismissed' : 'it is already linked to a coffee'}`);
    }
    const [first] = bag.parts;
    const refuse = (why: string) => new BagBatchError(`${first.name}: ${why}`);
    if (usedBags.has(bag)) throw refuse('it is in the list twice');
    usedBags.add(bag);

    if (row.coffeeId !== undefined) {
      if (usedCoffees.has(row.coffeeId)) throw refuse('another bag in the list links to the same coffee');
      usedCoffees.add(row.coffeeId);
      try {
        linkBeanConquerorBean(db, first.id, row.coffeeId);
      } catch (err) {
        if (err instanceof BeanLinkError) throw refuse(err.message);
        throw err;
      }
      data.linked.push({ coffeeId: row.coffeeId, bagId: first.id });
    } else {
      const roaster = row.roaster?.trim() || first.roaster?.trim();
      if (!roaster) throw refuse('it needs a roaster');
      const input = bagToCoffee(db, first.id, { stage: row.stage!, roaster: spell(roaster), gift: !!row.gift }, now, ctx);
      const { id } = createCoffee(db, input, now);
      linkBeanConquerorBean(db, first.id, id);
      data.created.push(id);
      usedCoffees.add(id);
    }
  }
  fillBlankCoffeeFields(db, data.created);
  markReviewed(db, now, [...usedCoffees]);
  const batchId = recordCoffees(db, data, importId, Date.parse(now));
  return { batchId, created: data.created.length, linked: data.linked.length };
}

export function commitBags(db: DatabaseSync, rows: BagRow[], importId: number | null = null): { batchId: number; created: number; linked: number } {
  if (!rows.length) throw new BagBatchError('No bags were selected');
  // A savepoint, not BEGIN: automatic mode runs inside the import's transaction.
  db.exec('SAVEPOINT commit_bags');
  try {
    const out = write(db, rows, importId);
    db.exec('RELEASE commit_bags');
    return out;
  } catch (err) {
    db.exec('ROLLBACK TO commit_bags; RELEASE commit_bags');
    throw err;
  }
}

// Automatic mode: only bags new in this import, with a roaster and nothing to decide.
export function autoCreate(db: DatabaseSync, newBeanIds: string[], importId: number): { batchId: number | null; created: number; waiting: number } {
  const bags = [...new Set(loadBags(db).values())];
  const matches = classifyBags(
    bags.map(({ parts: [p] }) => ({ id: p.id, name: p.name, roaster: p.roaster?.trim() || null, roastDate: p.roast_date, bcCreatedAt: p.bc_created_at })),
    getMatchCoffees(db)
  );
  const fresh = new Set(newBeanIds);
  const rows: BagRow[] = bags
    .filter(({ parts }) => parts.every((p) => fresh.has(p.id)) && parts[0].roaster?.trim() && matches.get(parts[0].id)!.kind === 'new')
    .map((bag) => ({ bagId: bag.parts[0].id, stage: bag.stage }));
  const done = rows.length ? commitBags(db, rows, importId) : null;
  if (!done) markReviewed(db, new Date().toISOString());
  return { batchId: done?.batchId ?? null, created: done?.created ?? 0, waiting: countUnmatchedBeanConquerorBeans(db) };
}
