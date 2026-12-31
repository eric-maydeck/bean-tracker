import type { DatabaseSync } from 'node:sqlite';
import type { CoffeeOriginField, CoffeeOriginFields, CoffeeRow } from '../types';
import { COFFEE_ORIGIN_FIELDS } from '../types.ts';
import { generateBaseSlug, isAutoSlug, uniqueSlug } from './slug.ts';
import { getRoasterImage } from './roasterImages.ts';
import { hostMatchesRoaster } from '../imageSuggest.ts';
import { localToday } from './localToday.ts';
import { coffeeImage } from '../coffeeImage.ts';
import type { SearchRow } from '../coffeeSearch.ts';
import type { MatchCoffee } from '../bagMatch.ts';
import { formatOriginField } from '../originFormat.ts';
import { formatLocked } from './standards.ts';
import { currentAccountId, imgBase, isOwner } from './db.ts';
import { getSharedDb } from './sharedDb.ts';
import { resolveRoast, ROAST_JOIN } from './roastLevels.ts';

export interface NewCoffeeInput extends CoffeeOriginFields {
  subscription_id?: number | null;
  roaster: string;
  coffee_name: string;
  origin: string | null;
  roast_level: string | null;
  // The level name the edit or clone form opened with; absent = the post had no such field.
  opened_roast_level?: string | null;
  roast_degrees?: number | null; // only createCoffee reads it, and it wins over the name
  processing: string | null;
  amount_g: number | null;
  cost: number | null;
  roast_date: string | null;
  frozen_start_date: string | null;
  frozen_end_date: string | null;
  rest_days_low: number | null;
  rest_days_high: number | null;
  image_url: string | null;
  product_url?: string | null;
  image_source_url?: string | null;
  status?: 'backlog' | 'open' | 'archive';
  opened_date?: string | null;
  moved_date?: string | null;
  decaf?: boolean;
  blend?: boolean;
  bean_base_id?: string | null;
}

const ORDER_BY_NAME = `ORDER BY c.roaster COLLATE NOCASE, c.coffee_name COLLATE NOCASE`;

// roast_level is read as the account's shown name of the stored number (the later alias wins over c.*'s text column).
const ROAST_COLUMNS = `rn.name AS roast_level, rn.shown AS roast_shown`;
// The writers keep the text column equal to that name (only a rollback to the previous release reads it).
const ROAST_TEXT = `(SELECT name FROM roast_names WHERE degrees = ?)`;

// grams_left: open coffees with a bag size and a linked bean only, over every
// portion of a frozen bag. The GROUP BY yields no row (NULL) when no bean is
// linked; MAX(0, NULL) stays NULL.
// roaster_image_url: the roaster's default image (roaster_images). ri.roaster on
// the left so the comparison uses its NOCASE collation.
// image_fill: the backdrop of whichever image the row displays (its own, else
// the roaster default), from image_fills; NULL until computed.
// image_copy: that same image's local copy (image_copies), else NULL; a coffee's
// own image never borrows the roaster's copy.
// The image prefix is inlined: usernames match [a-z0-9_-] (never a quote), so it is not injectable.
const listSelect = () => `SELECT c.*, ${ROAST_COLUMNS}, ri.image_url AS roaster_image_url, f.fill AS image_fill, f.banner AS image_banner,
  CASE WHEN NULLIF(c.image_url, '') IS NOT NULL
    THEN (SELECT '${imgBase()}/coffees/' || ic.file FROM image_copies ic WHERE ic.url = c.image_url AND ic.kind = 'coffees')
    ELSE (SELECT '${imgBase()}/roasters/' || ic.file FROM image_copies ic WHERE ic.url = ri.image_url AND ic.kind = 'roasters')
  END AS image_copy,
  EXISTS (SELECT 1 FROM beanconqueror_beans b WHERE b.coffee_id = c.id) AS in_bean_conqueror,
  CASE WHEN c.status = 'open' THEN MAX(0, ROUND((
    SELECT c.amount_g - TOTAL(br.ground_coffee_g) FROM beanconqueror_beans b
    LEFT JOIN beanconqueror_brews br ON br.bean_id = b.id WHERE b.coffee_id = c.id GROUP BY b.coffee_id
  ))) END AS grams_left
  FROM coffees c ${ROAST_JOIN} LEFT JOIN roaster_images ri ON ri.roaster = c.roaster
  LEFT JOIN image_fills f ON f.url = COALESCE(NULLIF(c.image_url, ''), ri.image_url)`;

// The rating and the private comment never leave through a row: pages are built from these rows, for visitors too (#335).
function unrated(row: unknown): CoffeeRow | undefined {
  if (row) {
    delete (row as Record<string, unknown>).rating;
    delete (row as Record<string, unknown>).rating_comment;
  }
  return row as CoffeeRow | undefined;
}
const unratedAll = (rows: unknown[]) => rows.map((r) => unrated(r)!);

// Every coffee, trimmed to what the search needs (no cost or dates).
export function getSearchRows(db: DatabaseSync): SearchRow[] {
  const rows = db.prepare(`${listSelect()} ${ORDER_BY_NAME}`).all() as unknown as CoffeeRow[];
  return rows.map((c) => {
    const img = coffeeImage(c, '');
    return {
      slug: c.slug, status: c.status, roaster: c.roaster, coffee_name: c.coffee_name, origin: c.origin,
      region: c.region, producer: c.producer, farm: c.farm, variety: c.variety, processing: c.processing,
      roast_level: c.roast_level, tasting_notes: c.tasting_notes, decaf: c.decaf,
      image: img && { src: img.src, fill: img.fill }
    };
  });
}

export function getBacklogCoffees(db: DatabaseSync): CoffeeRow[] {
  return unratedAll(db.prepare(`${listSelect()} WHERE c.status = 'backlog' ${ORDER_BY_NAME}`).all());
}

export function getOpenCoffees(db: DatabaseSync): CoffeeRow[] {
  return unratedAll(db.prepare(`${listSelect()} WHERE c.status = 'open' ${ORDER_BY_NAME}`).all());
}

export function getArchivedCoffees(db: DatabaseSync): CoffeeRow[] {
  return unratedAll(db.prepare(`${listSelect()} WHERE c.status = 'archive' ${ORDER_BY_NAME}`).all());
}

export function getNonArchivedCoffees(db: DatabaseSync): CoffeeRow[] {
  return unratedAll(db.prepare(`${listSelect()} WHERE c.status != 'archive' ${ORDER_BY_NAME}`).all());
}

const DISTINCT_VALUE_COLUMNS = ['roaster', 'origin', 'processing'] as const;
export type DistinctValueColumn = (typeof DISTINCT_VALUE_COLUMNS)[number];

// Powers <datalist> autocomplete on the coffee form. Column is restricted to a
// fixed allowlist (not user input) so string-building it into SQL is safe.
export function getDistinctFieldValues(db: DatabaseSync, column: DistinctValueColumn): string[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT ${column} as value FROM coffees WHERE ${column} IS NOT NULL AND ${column} != '' ORDER BY ${column} COLLATE NOCASE`
    )
    .all() as { value: string }[];
  return rows.map((r) => r.value);
}

// Every coffee, for matching BQ bags against (bagMatch.ts).
export function getMatchCoffees(db: DatabaseSync): MatchCoffee[] {
  const rows = db
    .prepare(
      `SELECT c.id, c.slug, c.roaster, c.coffee_name, c.roast_date, c.status, c.created_at,
         EXISTS (SELECT 1 FROM beanconqueror_beans b WHERE b.coffee_id = c.id) AS has_bag
       FROM coffees c`
    )
    .all() as unknown as MatchCoffee[];
  return rows.map((r) => ({ ...r, has_bag: !!r.has_bag }));
}

export type FillHistoryRow = Pick<
  CoffeeRow,
  'id' | 'roaster' | 'product_url' | 'roast_level' | 'roast_degrees' | 'amount_g' | 'rest_days_low' | 'rest_days_high'
>;

// Everything the product-page fill (and the rest suggestion) learns from:
// every coffee, archived included.
export function getFillHistory(db: DatabaseSync): FillHistoryRow[] {
  return db
    .prepare(`SELECT c.id, c.roaster, c.product_url, c.roast_degrees, rn.name AS roast_level, c.amount_g, c.rest_days_low, c.rest_days_high
      FROM coffees c ${ROAST_JOIN}`)
    .all() as FillHistoryRow[];
}

export function getCoffeeById(db: DatabaseSync, id: number): CoffeeRow | undefined {
  return unrated(db.prepare(`SELECT c.*, ${ROAST_COLUMNS} FROM coffees c ${ROAST_JOIN} WHERE c.id = ?`).get(id));
}

export function getCoffeeBySlug(db: DatabaseSync, slug: string): CoffeeRow | undefined {
  return unrated(db.prepare(`${listSelect()} WHERE c.slug = ?`).get(slug));
}

export function getRedirectSlug(db: DatabaseSync, oldSlug: string): string | undefined {
  const row = db
    .prepare(`SELECT c.slug FROM slug_redirects r JOIN coffees c ON c.id = r.coffee_id WHERE r.old_slug = ?`)
    .get(oldSlug) as { slug: string } | undefined;
  return row?.slug;
}

// Save-time dedupe: an image identical to the roaster's default is stored as
// NULL, so the coffee keeps inheriting it (and follows later default changes).
function ownImageUrl(db: DatabaseSync, roaster: string, imageUrl: string | null): string | null {
  const url = imageUrl?.trim() || null;
  return url != null && url === getRoasterImage(db, roaster) ? null : url;
}

// Credit page for the image: only with an own image (none, or the roaster default, has no source page).
function sourceFor(db: DatabaseSync, input: NewCoffeeInput): string | null {
  return ownImageUrl(db, input.roaster, input.image_url) ? (input.image_source_url?.trim() || null) : null;
}

// Locked fields are always written in the standard form; an unformattable value is stored as given.
function lockedInput(input: NewCoffeeInput): NewCoffeeInput {
  const out = { ...input } as Record<string, unknown>;
  for (const f of ['elevation', 'origin', 'cost', 'harvest_time']) {
    if (out[f] != null) out[f] = formatLocked(f, out[f] as string | number).value;
  }
  return out as unknown as NewCoffeeInput;
}

// `now` stamps created_at and updated_at: a batch passes one instant for all its coffees.
export function createCoffee(db: DatabaseSync, raw: NewCoffeeInput, now = new Date().toISOString()): { id: number; slug: string } {
  const input = lockedInput(raw);
  const roastDegrees = input.roast_degrees ?? resolveRoast(db, input.roast_level);
  const status = input.status ?? 'backlog';
  const drank = status === 'archive' ? 1 : 0;
  const movedDate = status === 'archive' ? (input.moved_date ?? now) : null;
  const decaf = input.decaf ? 1 : 0;
  const blend = input.blend ? 1 : 0;
  const slug = uniqueSlug(
    db,
    generateBaseSlug({
      roaster: input.roaster,
      coffeeName: input.coffee_name,
      roastDate: input.roast_date,
      createdAt: now
    })
  );

  const result = db
    .prepare(
      `INSERT INTO coffees (
        roaster, coffee_name, origin, roast_level, roast_degrees, processing,
        amount_g, cost, roast_date, frozen_start_date, frozen_end_date,
        rest_days_low, rest_days_high, image_url, product_url, image_source_url, slug, drank, status, moved_date, decaf, blend, subscription_id, created_at, updated_at,
        bean_base_id, opened_date, ${COFFEE_ORIGIN_FIELDS.join(', ')}
      ) VALUES (?, ?, ?, ${ROAST_TEXT}, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${', ?'.repeat(COFFEE_ORIGIN_FIELDS.length)})`
    )
    .run(
      input.roaster,
      input.coffee_name,
      input.origin,
      roastDegrees,
      roastDegrees,
      input.processing,
      input.amount_g,
      input.cost,
      input.roast_date,
      input.frozen_start_date,
      input.frozen_end_date,
      input.rest_days_low,
      input.rest_days_high,
      ownImageUrl(db, input.roaster, input.image_url),
      input.product_url ?? null,
      sourceFor(db, input),
      slug,
      drank,
      status,
      movedDate,
      decaf,
      blend,
      input.subscription_id ?? null,
      now,
      now,
      input.bean_base_id ?? null,
      input.opened_date ?? null,
      ...COFFEE_ORIGIN_FIELDS.map((f) => input[f] ?? null)
    );

  return { id: Number(result.lastInsertRowid), slug };
}

export function updateCoffee(db: DatabaseSync, id: number, raw: NewCoffeeInput, slug: string): void {
  const input = lockedInput(raw);
  const before = db.prepare(`SELECT c.slug, c.roast_degrees AS degrees, rn.name AS roast FROM coffees c ${ROAST_JOIN} WHERE c.id = ?`)
    .get(id) as { slug: string; degrees: number | null; roast: string | null } | undefined;
  const oldSlug = before?.slug;
  // The level the form opened with (else the one the number shows now) is no change: the number stays exact, whether it
  // shows rounded or its name has moved since.
  const opened = input.opened_roast_level === undefined ? before?.roast : input.opened_roast_level;
  const roastDegrees = input.roast_level?.toLowerCase() === opened?.toLowerCase()
    ? (before?.degrees ?? null)
    : resolveRoast(db, input.roast_level);
  const now = new Date().toISOString();
  const decaf = input.decaf ? 1 : 0;
  const blend = input.blend ? 1 : 0;
  db.prepare(
    `UPDATE coffees SET
      roaster = ?, coffee_name = ?, origin = ?, roast_level = CASE WHEN ? IS NULL AND roast_degrees IS NULL THEN roast_level ELSE ${ROAST_TEXT} END, roast_degrees = ?, processing = ?,
      amount_g = ?, cost = ?, roast_date = ?, frozen_start_date = ?, frozen_end_date = ?,
      rest_days_low = ?, rest_days_high = ?, image_url = ?, product_url = ?, image_source_url = ?, slug = ?, decaf = ?, blend = ?, updated_at = ?
    WHERE id = ?`
  ).run(
    input.roaster,
    input.coffee_name,
    input.origin,
    input.roast_level, // blank over unmatched text (no number) keeps the text (spec 4.3)
    roastDegrees,
    roastDegrees,
    input.processing,
    input.amount_g,
    input.cost,
    input.roast_date,
    input.frozen_start_date,
    input.frozen_end_date,
    input.rest_days_low,
    input.rest_days_high,
    ownImageUrl(db, input.roaster, input.image_url),
    input.product_url ?? null,
    sourceFor(db, input),
    slug,
    decaf,
    blend,
    now,
    id
  );
  // undefined = not sent: keep the link. The FK rejects a plan that doesn't exist.
  if (input.subscription_id !== undefined) {
    db.prepare(`UPDATE coffees SET subscription_id = ? WHERE id = ?`).run(input.subscription_id, id);
  }
  if (input.bean_base_id !== undefined) {
    db.prepare(`UPDATE coffees SET bean_base_id = ? WHERE id = ?`).run(input.bean_base_id || null, id);
  }
  // Same rule for the origin details: undefined = not sent, '' / null clears.
  for (const f of COFFEE_ORIGIN_FIELDS) {
    if (input[f] !== undefined) db.prepare(`UPDATE coffees SET ${f} = ? WHERE id = ?`).run(input[f] || null, id);
  }
  if (oldSlug && oldSlug !== slug) {
    // Renaming back to one of this coffee's own old slugs reclaims it.
    db.prepare(`DELETE FROM slug_redirects WHERE old_slug = ? AND coffee_id = ?`).run(slug, id);
    db.prepare(`INSERT INTO slug_redirects (old_slug, coffee_id) VALUES (?, ?)`).run(oldSlug, id);
  }
}

// A one-field correction, applied only while the field still holds `from`
// (exactly: null and '' differ, so `from` is copied from the DB, never typed)
// and, when given, the coffee's roaster is `roaster` (so a batch can't land on
// another DB's coffee with the same id: test and seed DBs).
export type CoffeeFix = {
  coffee_id: number;
  roaster?: string;
  field: 'roast_date' | 'coffee_name' | 'origin' | 'processing' | 'product_url' | 'image_url' | 'roast_level'
    | 'frozen_end_date' | 'rest_days_low' | 'rest_days_high' | 'bean_base_id' | CoffeeOriginField
    | 'amount_g' | 'cost' | 'decaf';
  from: string | number | null;
  to: string | number | null; // null clears (roast_level)
};

// Same as a UI edit (coffeeBatchActions' nextSlug + updateCoffee): an
// auto-generated slug follows a base-slug change, the old one redirects; a
// custom slug is kept. Returns why it was skipped, or null when applied.
export function applyCoffeeFix(db: DatabaseSync, f: CoffeeFix): string | null {
  const c = getCoffeeById(db, f.coffee_id);
  if (!c) return 'coffee not found';
  if (f.roaster !== undefined && c.roaster !== f.roaster) return `roaster is '${c.roaster}', expected '${f.roaster}'`;
  if (c[f.field] !== f.from) return `${f.field} is '${c[f.field]}', expected '${f.from}'`;
  const to = typeof f.to === 'string' ? formatOriginField(f.field, f.to) : f.to;
  if (f.field === 'roast_level' && to !== null && resolveRoast(db, String(to)) === null) return `'${to}' is not a shown roast level`;
  const next = { ...c, [f.field]: to, decaf: f.field === 'decaf' ? f.to === 1 : c.decaf === 1, blend: c.blend === 1 };
  const base = (x: { roaster: string; coffee_name: string; roast_date: string | null }) =>
    generateBaseSlug({ roaster: x.roaster, coffeeName: x.coffee_name, roastDate: x.roast_date, createdAt: c.created_at });
  const regen = base(next) !== base(c) && isAutoSlug(c.slug, base(c));
  updateCoffee(db, c.id, next, regen ? uniqueSlug(db, base(next), c.id) : c.slug);
  return null;
}

// Deletes a coffee only when roaster and name match and nothing references it:
// every table with a foreign key to coffees is checked (slug redirects included).
// Returns why it was skipped, or null when deleted.
export function applyCoffeeDelete(
  db: DatabaseSync,
  d: { coffee_id: number; roaster: string; coffee_name: string }
): string | null {
  const c = getCoffeeById(db, d.coffee_id);
  if (!c) return 'coffee not found';
  if (c.roaster !== d.roaster || c.coffee_name !== d.coffee_name) {
    return `is '${c.roaster}' / '${c.coffee_name}', expected '${d.roaster}' / '${d.coffee_name}'`;
  }
  const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[];
  for (const { name } of tables) {
    const fks = db.prepare(`SELECT "from" AS col FROM pragma_foreign_key_list(?) WHERE "table" = 'coffees' COLLATE NOCASE`).all(name) as {
      col: string;
    }[];
    for (const { col } of fks) {
      if (db.prepare(`SELECT 1 FROM "${name}" WHERE "${col}" = ? LIMIT 1`).get(d.coffee_id)) {
        return `still referenced by ${name}.${col}`;
      }
    }
  }
  db.prepare(`DELETE FROM coffees WHERE id = ?`).run(d.coffee_id);
  return null;
}

// A product page backfill batch (productPageBackfill.ts), generated:
// the reviewed fixes, the picked pages as
// roaster websites, and when the find run called Tavily (so prod's rolling
// budget counts those calls).
export type CoffeeFixBatch = {
  marker: string;
  fixes: CoffeeFix[];
  deletes?: { coffee_id: number; roaster: string; coffee_name: string }[];
  websites: { roaster: string; url: string }[];
  tavilyCalls: string[];
};

// Applied once at boot (db.ts) in one transaction, then the marker stops a
// re-run. A fix whose field no longer holds `from` is logged and skipped. A
// website is stored as its origin only when the roaster has none (NOCASE key)
// and the host looks like the roaster's (pickCandidate's rule). No marker on a
// DB with no coffees yet, like applyRoasterImageDefaults.
export function applyCoffeeFixes(
  db: DatabaseSync,
  batch: CoffeeFixBatch
): { fixed: number; skipped: string[]; websites: number; usage: number } | null {
  if (!db.prepare(`SELECT 1 FROM coffees LIMIT 1`).get()) return null;
  if (db.prepare(`SELECT 1 FROM app_meta WHERE key = ?`).get(batch.marker)) return null;
  const skipped: string[] = [];
  let fixed = 0;
  let websites = 0;
  const sites: { roaster: string; url: string }[] = [];
  db.exec('BEGIN');
  try {
    for (const f of batch.fixes) {
      const why = applyCoffeeFix(db, f);
      if (why) skipped.push(`coffee ${f.coffee_id} ${f.field}: ${why}`);
      else fixed++;
    }
    for (const d of batch.deletes ?? []) {
      const why = applyCoffeeDelete(db, d);
      if (why) skipped.push(`coffee ${d.coffee_id} delete: ${why}`);
      else fixed++;
    }
    for (const w of batch.websites) {
      if (hostMatchesRoaster(w.url, w.roaster)) {
        sites.push({ roaster: w.roaster.trim(), url: new URL(w.url).origin });
      }
    }
    db.prepare(`INSERT INTO app_meta (key, value) VALUES (?, ?)`).run(batch.marker, new Date().toISOString());
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  // After COMMIT: the owner's websites and the usage rows live in shared.db, and writing them while this transaction
  // holds a read lock on the attached shared.db would block. ponytail: a crash between COMMIT and here loses them
  // (the marker is already set); acceptable for one-off budget/website hints.
  if (sites.length) {
    const addSite = (isOwner(currentAccountId()) ? getSharedDb() : db).prepare(`INSERT OR IGNORE INTO main.roaster_websites (roaster, url) VALUES (?, ?)`);
    for (const w of sites) websites += Number(addSite.run(w.roaster, w.url).changes);
  }
  if (batch.tavilyCalls?.length) {
    const addUsage = getSharedDb().prepare(`INSERT INTO search_usage (provider, at, account_id) VALUES ('tavily', ?, ?)`);
    for (const at of batch.tavilyCalls) addUsage.run(at, currentAccountId());
  }
  console.log(
    `coffee fixes (${batch.marker}): applied ${fixed}, skipped ${skipped.length}, ` +
      `websites ${websites}, tavily calls ${batch.tavilyCalls.length}`
  );
  for (const s of skipped) console.log(`  skipped ${s}`);
  return { fixed, skipped, websites, usage: batch.tavilyCalls.length };
}

export function openCoffee(db: DatabaseSync, id: number): void {
  const now = new Date().toISOString();
  const today = localToday();
  const coffee = getCoffeeById(db, id);
  const needsThaw = coffee?.frozen_start_date != null && coffee?.frozen_end_date == null;
  if (needsThaw) {
    db.prepare(
      `UPDATE coffees SET status = 'open', opened_date = ?, frozen_end_date = ?, updated_at = ?
       WHERE id = ? AND status = 'backlog'`
    ).run(now, today, now, id);
  } else {
    db.prepare(
      `UPDATE coffees SET status = 'open', opened_date = ?, updated_at = ?
       WHERE id = ? AND status = 'backlog'`
    ).run(now, now, id);
  }
}

export function unopenCoffee(db: DatabaseSync, id: number): void {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE coffees SET status = 'backlog', opened_date = NULL, updated_at = ?
     WHERE id = ? AND status = 'open'`
  ).run(now, id);
}

export function freezeCoffee(db: DatabaseSync, id: number): void {
  const now = new Date().toISOString();
  const today = localToday();
  db.prepare(
    `UPDATE coffees SET frozen_start_date = ?, frozen_end_date = NULL, updated_at = ?
     WHERE id = ? AND status = 'backlog'`
  ).run(today, now, id);
}

export function thawCoffee(db: DatabaseSync, id: number): void {
  const now = new Date().toISOString();
  const today = localToday();
  db.prepare(
    `UPDATE coffees SET frozen_end_date = ?, updated_at = ?
     WHERE id = ? AND status = 'backlog'`
  ).run(today, now, id);
}

export function archiveCoffee(db: DatabaseSync, id: number): void {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE coffees SET drank = 1, status = 'archive', moved_date = ?, updated_at = ?
     WHERE id = ? AND status != 'archive'`
  ).run(now, now, id);
}

// Un-archive: an opened coffee goes back to open, an unopened one to the backlog. drank = 0 either way: it is back in
// rotation, not finished (urgency.ts rates a drank coffee "Done").
export function unarchiveCoffee(db: DatabaseSync, id: number): void {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE coffees SET status = CASE WHEN opened_date IS NOT NULL THEN 'open' ELSE 'backlog' END,
       drank = 0, moved_date = NULL, updated_at = ?
     WHERE id = ? AND status = 'archive'`
  ).run(now, id);
}

// What a status action changes, so an Undo can put the exact values back (frozen dates included).
export interface CoffeeState {
  id: number; status: string; opened_date: string | null; frozen_start_date: string | null; frozen_end_date: string | null;
  drank: number; moved_date: string | null;
}
export function coffeeState(db: DatabaseSync, id: number): CoffeeState | undefined {
  return db
    .prepare(`SELECT id, status, opened_date, frozen_start_date, frozen_end_date, drank, moved_date FROM coffees WHERE id = ?`)
    .get(id) as CoffeeState | undefined;
}
const sameState = (a: CoffeeState | undefined, b: CoffeeState) => !!a && JSON.stringify(a) === JSON.stringify(b);

// Undo: put `before` back, but only where the coffee is still exactly as the action left it (`after`); otherwise
// nothing changes and the error says why (no silent no-op).
export function restoreCoffeeStates(db: DatabaseSync, before: CoffeeState[], after: CoffeeState[]): void {
  if (!before.length || before.length !== after.length) throw new Error('Nothing to undo.');
  if (!after.every((a) => sameState(coffeeState(db, a.id), a))) throw new Error('That coffee changed since, so Undo did nothing.');
  const now = new Date().toISOString();
  const set = db.prepare(
    `UPDATE coffees SET status = ?, opened_date = ?, frozen_start_date = ?, frozen_end_date = ?, drank = ?, moved_date = ?, updated_at = ? WHERE id = ?`
  );
  for (const s of before) set.run(s.status, s.opened_date, s.frozen_start_date, s.frozen_end_date, s.drank, s.moved_date, now, s.id);
}

export function deleteCoffee(db: DatabaseSync, id: number): void {
  // Its bag comes back to the review page already looked at, so it starts unticked (as unlinking does).
  db.prepare(`UPDATE beanconqueror_beans SET reviewed_at = ? WHERE coffee_id = ?`).run(new Date().toISOString(), id);
  db.prepare(`DELETE FROM coffees WHERE id = ?`).run(id);
}
