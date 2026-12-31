// Bean Conqueror bean ↔ coffee links: one coffee per bean, one bag per coffee.
// A bag is one bean, or the several BQ clones when it is frozen in portions
// (same frozen_group_id); linking, unlinking and dismissing act on the whole bag.
// db.ts imports this file, so value imports here must use explicit .ts
// extensions (node scripts load db.ts).
import type { DatabaseSync } from 'node:sqlite';
import type { LinkableCoffee } from '../linkPicker';
import { coffeeBeanUuid, madeSince } from './bqBeanUuid.ts';
import { applyCoffeeFix, type CoffeeFix } from './coffees.ts';

// The old "tracked" test. Now it only drives the backfill, auto-link and suggestions.
const EXACT_MATCH = `c.roaster = b.roaster AND c.coffee_name = b.name AND c.roast_date = b.roast_date`;
const COFFEE_HAS_BEAN = `EXISTS (SELECT 1 FROM beanconqueror_beans x WHERE x.coffee_id = c.id)`;
// The bag a bean row belongs to.
export const bagKey = (t: string) => `COALESCE(NULLIF(${t}.frozen_group_id, ''), ${t}.id)`;

// One time, when the column is added: link each bean whose exact match is
// unambiguous (exactly one coffee has its roaster + name + roast date, and no
// other bean shares that key). Duplicate bags stay unlinked for reconciliation.
export function backfillBeanConquerorLinks(db: DatabaseSync): void {
  db.exec(`
    UPDATE beanconqueror_beans AS b
    SET coffee_id = (SELECT c.id FROM coffees c WHERE ${EXACT_MATCH})
    WHERE (SELECT COUNT(*) FROM coffees c WHERE ${EXACT_MATCH}) = 1
      AND (SELECT COUNT(*) FROM beanconqueror_beans b2
           WHERE b2.roaster = b.roaster AND b2.name = b.name AND b2.roast_date = b.roast_date) = 1`);
}

// Beans the patch or Export to BQ created carry coffeeBeanUuid(coffee id): link a
// new one to that coffee when the coffee has no bean yet and isn't newer than the
// bean (see madeSince). Runs before the match-by-key auto-link, which then skips
// what's linked.
export function linkDerivedBeans(db: DatabaseSync, newBeans: readonly { id: string; bcUnix?: number | null }[]): number {
  const made = new Map(newBeans.map((b) => [b.id, b.bcUnix]));
  const link = db.prepare(`UPDATE beanconqueror_beans SET coffee_id = ? WHERE id = ? AND coffee_id IS NULL`);
  let linked = 0;
  const coffees = db.prepare(`SELECT c.id, c.created_at FROM coffees c WHERE NOT ${COFFEE_HAS_BEAN}`).all();
  for (const { id, created_at } of coffees as { id: number; created_at: string }[]) {
    const uuid = [coffeeBeanUuid(id), coffeeBeanUuid(id, created_at)].find((u) => madeSince(made.get(u), created_at));
    if (uuid) linked += Number(link.run(id, uuid).changes);
  }
  return linked;
}

// After each import, for the bags that are entirely new in it only (existing
// beans are never matched by name, so a manual Unlink sticks). The same
// "unambiguous both ways" rule as the backfill, with a bag as one candidate:
// exactly one unlinked coffee matches it (any portion), and that coffee is
// matched by exactly one of this import's bags. A bag is also skipped when an
// existing unlinked, non-dismissed bean has the same key (a duplicate bag:
// which one the coffee is, is for the user to say). Links the matched portion;
// linkBeanConquerorBags does the rest.
// (Not shared with the backfill's SQL: that one counts every bean, this one
// only the new, unlinked ones.)
export function autoLinkBeanConquerorBeans(db: DatabaseSync, newBeanIds: readonly string[]): number {
  // One query for every new bean: the id list is parsed once, not once per bean.
  const matches = db.prepare(
    `SELECT ${bagKey('b')} AS bag, b.id AS bean_id, c.id FROM beanconqueror_beans b JOIN coffees c ON ${EXACT_MATCH}
     WHERE b.id IN (SELECT value FROM json_each(?1)) AND b.coffee_id IS NULL AND b.dismissed_at IS NULL AND NOT ${COFFEE_HAS_BEAN}
       AND NOT EXISTS (SELECT 1 FROM beanconqueror_beans m
         WHERE ${bagKey('m')} = ${bagKey('b')} AND (m.coffee_id IS NOT NULL OR m.id NOT IN (SELECT value FROM json_each(?1))))
       AND NOT EXISTS (SELECT 1 FROM beanconqueror_beans x
         WHERE x.roaster = b.roaster AND x.name = b.name AND x.roast_date = b.roast_date
           AND x.coffee_id IS NULL AND x.dismissed_at IS NULL
           AND x.id NOT IN (SELECT value FROM json_each(?1)))`
  ).all(JSON.stringify(newBeanIds)) as { bag: string; bean_id: string; id: number }[];
  const byBag = new Map<string, Map<number, string>>(); // bag -> matching coffee id -> a portion that matched it
  for (const r of matches) byBag.set(r.bag, (byBag.get(r.bag) ?? new Map()).set(r.id, r.bean_id));
  const bagsPerCoffee = new Map<number, number>();
  for (const m of byBag.values()) for (const c of m.keys()) bagsPerCoffee.set(c, (bagsPerCoffee.get(c) ?? 0) + 1);
  const link = db.prepare(`UPDATE beanconqueror_beans SET coffee_id = ? WHERE id = ?`);
  let linked = 0;
  for (const m of byBag.values()) {
    const [[coffeeId, beanId]] = m;
    if (m.size === 1 && bagsPerCoffee.get(coffeeId) === 1) {
      link.run(coffeeId, beanId);
      linked++;
    }
  }
  return linked;
}

// BQ can delete the original when a bag is frozen whole before any brew. A
// stored bean that left the export, never brewed, and is the only one with the
// roaster, name and roast date of exactly one all-new bag joins that bag, with
// no weight or cost (the portions carry them), so its link or dismissal carries
// over. Run before the linking steps.
export function foldDeletedOriginals(db: DatabaseSync, exportIds: readonly string[], newBeanIds: readonly string[]): void {
  // NULL roaster or roast date never equals, so those aren't folded.
  const pairs = db
    .prepare(
      `SELECT DISTINCT o.id, p.frozen_group_id AS bag
       FROM beanconqueror_beans o JOIN beanconqueror_beans p
         ON p.roaster = o.roaster AND p.name = o.name AND p.roast_date = o.roast_date
       WHERE COALESCE(o.frozen_group_id, '') = '' AND o.id NOT IN (SELECT value FROM json_each(?1))
         AND NOT EXISTS (SELECT 1 FROM beanconqueror_brews r WHERE r.bean_id = o.id)
         AND p.frozen_group_id <> ''
         AND NOT EXISTS (SELECT 1 FROM beanconqueror_beans m
           WHERE m.frozen_group_id = p.frozen_group_id AND m.id NOT IN (SELECT value FROM json_each(?2)))`
    )
    .all(JSON.stringify(exportIds), JSON.stringify(newBeanIds)) as { id: string; bag: string }[];
  const fold = db.prepare(`UPDATE beanconqueror_beans SET frozen_group_id = ?, weight_g = 0, cost = 0 WHERE id = ?`);
  for (const p of pairs) {
    if (pairs.filter((x) => x.id === p.id || x.bag === p.bag).length === 1) fold.run(p.bag, p.id);
  }
}

// After the auto-link, on every import: a bag whose linked portions all point
// at one coffee takes the rest with it (new portions, and data from before
// portions were grouped; Unlink clears the whole bag, so this can't undo it),
// and a new portion of a dismissed bag is dismissed.
export function linkBeanConquerorBags(db: DatabaseSync, newBeanIds: readonly string[]): void {
  db.exec(`
    UPDATE beanconqueror_beans AS b
    SET coffee_id = (SELECT MIN(x.coffee_id) FROM beanconqueror_beans x WHERE x.frozen_group_id = b.frozen_group_id),
        dismissed_at = NULL
    WHERE b.coffee_id IS NULL AND b.frozen_group_id <> ''
      AND (SELECT COUNT(DISTINCT x.coffee_id) FROM beanconqueror_beans x WHERE x.frozen_group_id = b.frozen_group_id) = 1`);
  // Existing members: all dismissed (MIN over 0/1), and at least one.
  db.prepare(
    `UPDATE beanconqueror_beans AS b SET dismissed_at = ?1
     WHERE b.coffee_id IS NULL AND b.frozen_group_id <> '' AND b.id IN (SELECT value FROM json_each(?2))
       AND (SELECT MIN(x.dismissed_at IS NOT NULL) FROM beanconqueror_beans x
         WHERE x.frozen_group_id = b.frozen_group_id AND x.id NOT IN (SELECT value FROM json_each(?2))) = 1`
  ).run(new Date().toISOString(), JSON.stringify(newBeanIds));
}

// Message is shown to the user as-is.
export class BeanLinkError extends Error {}

// Links every unlinked portion of the bean's bag.
export function linkBeanConquerorBean(db: DatabaseSync, beanId: string, coffeeId: number): void {
  const bean = db.prepare(`SELECT coffee_id, ${bagKey('b')} AS bag FROM beanconqueror_beans b WHERE id = ?`).get(beanId) as
    | { coffee_id: number | null; bag: string }
    | undefined;
  if (!bean) throw new BeanLinkError('That Bean Conqueror bean no longer exists');
  if (bean.coffee_id !== null && bean.coffee_id !== coffeeId) throw new BeanLinkError('That bean is already linked to another coffee');
  const coffee = db.prepare(`SELECT coffee_name FROM coffees WHERE id = ?`).get(coffeeId) as
    | { coffee_name: string }
    | undefined;
  if (!coffee) throw new BeanLinkError('That coffee no longer exists');
  if (bean.coffee_id === null && db.prepare(`SELECT 1 FROM beanconqueror_beans b WHERE coffee_id = ? AND ${bagKey('b')} <> ?`).get(coffeeId, bean.bag)) {
    throw new BeanLinkError(`${coffee.coffee_name} is already linked to a Bean Conqueror bean`);
  }
  db.prepare(`UPDATE beanconqueror_beans AS b SET coffee_id = ? WHERE coffee_id IS NULL AND ${bagKey('b')} = ?`).run(coffeeId, bean.bag);
}

// Unlink means "back to Not yet tracked", so a dismissal is cleared too. reviewed_at: it starts unticked there.
export function unlinkBeanConquerorBean(db: DatabaseSync, coffeeId: number): boolean {
  const { changes } = db
    .prepare(`UPDATE beanconqueror_beans SET coffee_id = NULL, dismissed_at = NULL, reviewed_at = ? WHERE coffee_id = ?`)
    .run(new Date().toISOString(), coffeeId);
  return Number(changes) > 0;
}

// The bag behind a coffee: its oldest portion's id and name, every portion's
// brews, and how many portions carry weight (a folded original carries none).
export function getLinkedBean(db: DatabaseSync, coffeeId: number): { id: string; name: string; brewCount: number; portions: number } | null {
  const row = db
    .prepare(
      `SELECT b.id, b.name,
         (SELECT COUNT(*) FROM beanconqueror_brews r JOIN beanconqueror_beans x ON x.id = r.bean_id WHERE x.coffee_id = ?1) AS brew_count,
         (SELECT COUNT(*) FROM beanconqueror_beans x WHERE x.coffee_id = ?1 AND x.weight_g IS NOT 0) AS portions
       FROM beanconqueror_beans b WHERE b.coffee_id = ?1 ORDER BY b.bc_created_at, b.id LIMIT 1`
    )
    .get(coffeeId) as { id: string; name: string; brew_count: number; portions: number } | undefined;
  return row ? { id: row.id, name: row.name, brewCount: row.brew_count, portions: row.portions } : null;
}

export function getLinkableCoffees(db: DatabaseSync): LinkableCoffee[] {
  return db
    .prepare(
      `SELECT c.id, c.slug, c.roaster, c.coffee_name, c.roast_date, c.status, c.created_at FROM coffees c
       WHERE NOT ${COFFEE_HAS_BEAN}
       ORDER BY c.roaster COLLATE NOCASE, c.coffee_name COLLATE NOCASE, c.roast_date, c.created_at`
    )
    .all() as unknown as LinkableCoffee[];
}

export type BeanCoffeePair = { bean_id: string; coffee_id: number };
export const PAIRS_MARKER = 'beanconqueror_pairs_2026_10_applied';

// The 2026-10 reconciliation's agreed pairs (beanConquerorPairs.ts), applied
// once at boot. The marker stops a re-run from re-linking anything unlinked
// later. No marker is set while there's nothing to apply (an empty list, or a
// DB with no beans yet), so shipping the list later still works. A pair whose
// bean or coffee is gone or linked elsewhere is skipped and logged.
// Later batches pass their own marker and may carry coffee fixes.
export function applyBeanConquerorPairs(
  db: DatabaseSync,
  pairs: readonly BeanCoffeePair[],
  fixes: readonly CoffeeFix[] = [],
  marker = PAIRS_MARKER
): { applied: number; skipped: string[]; fixed: number; fixSkipped: string[] } | null {
  if (pairs.length === 0) return null;
  if (!db.prepare(`SELECT 1 FROM beanconqueror_beans LIMIT 1`).get()) return null;
  if (db.prepare(`SELECT 1 FROM app_meta WHERE key = ?`).get(marker)) return null;
  const skipped: string[] = [];
  const fixSkipped: string[] = [];
  let applied = 0;
  let fixed = 0;
  db.exec('BEGIN');
  try {
    for (const p of pairs) {
      try {
        linkBeanConquerorBean(db, p.bean_id, p.coffee_id);
        applied++;
      } catch (err) {
        if (!(err instanceof BeanLinkError)) throw err;
        skipped.push(`${p.bean_id} → ${p.coffee_id}: ${err.message}`);
      }
    }
    for (const f of fixes) {
      const why = applyCoffeeFix(db, f);
      if (why) fixSkipped.push(`coffee ${f.coffee_id} ${f.field} → '${f.to}': ${why}`);
      else fixed++;
    }
    db.prepare(`INSERT INTO app_meta (key, value) VALUES (?, ?)`).run(marker, new Date().toISOString());
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  console.log(`beanconqueror pairs (${marker}): applied ${applied}, skipped ${skipped.length}`);
  for (const s of skipped) console.log(`  skipped ${s}`);
  if (fixes.length) console.log(`beanconqueror coffee fixes: applied ${fixed}, skipped ${fixSkipped.length}`);
  for (const s of fixSkipped) console.log(`  skipped ${s}`);
  return { applied, skipped, fixed, fixSkipped };
}
