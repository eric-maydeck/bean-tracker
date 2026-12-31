// Export to BQ (#160): compares the kept export with the site, remembers what the person unticked, and builds the
// zip BQ imports. Restoring it replaces everything in BQ, so nothing but the ticked changes may differ from the kept one.
// Loads in plain node: explicit .ts extensions only.
import type { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { isDay, localStamp } from '../localDate.ts';
import { COFFEE_ORIGIN_LABELS } from '../types.ts';
import { counts, type ExportCoffee, type ExportNew, type ExportView, type Pick } from '../bqExportRows.ts';
import { getBrewingZone } from './db.ts';
import { hiddenCosts } from './costHiding.ts';
import { readKept } from './keptExport.ts';
import { getRoastNames } from './roastLevels.ts';
import { bcRoastDate } from './beanConquerorJson.ts';
import { coffeeBeanUuid, madeSince } from './bqBeanUuid.ts';
import {
  applyPatchPlan, bqBlank, fieldValue, FIELDS, looksLike, newBean, ORIGIN, PER_PORTION, readBqExport, rewriteZip, same,
  type BeanOriginPatch, type BeanPatch, type Kind, type PatchCoffee, type PatchPlan
} from './bqPatch.ts';

/** The message is shown as is. */
export class ExportError extends Error {}
const STALE = 'Your coffees or your BQ data changed since this list loaded. Check it again, then download.';
export const NO_EXPORT = 'There is no BQ export to build from. Import one first.';

type Rec = Record<string, unknown>;
type Column = { field: string; key: string; kind: Kind; origin?: true; fillOnly?: true; get: (c: PatchCoffee) => unknown };
const [NAME, ...REST] = FIELDS.map((f): Column => ({ field: f.keep, key: f.key, kind: f.kind, fillOnly: f.fillOnly, get: f.get }));
// Roaster is not in bqPatch's FIELDS: the laptop patch never writes it.
const COLUMNS: Column[] = [
  NAME,
  { field: 'roaster', key: 'roaster', kind: 'str', get: (c) => c.roaster },
  ...REST,
  ...ORIGIN.map(([field, key]): Column => ({ field, key, kind: 'str', origin: true, get: (c) => c[field as keyof PatchCoffee] }))
];
const LABELS: Record<string, string> = {
  ...COFFEE_ORIGIN_LABELS,
  coffee_name: 'Name', roaster: 'Roaster', product_url: 'Product link', roast_date: 'Roast date', roast_level: 'Roast level',
  amount_g: 'Weight (g)', cost: 'Cost', decaf: 'Decaf', blend: 'Bean mix', tasting_notes: 'Flavour profile',
  status: 'Archived', frozen_start_date: 'Freeze date', frozen_end_date: 'Thaw date', origin: 'Country', processing: 'Processing'
};

const uuidOf = (b: Rec) => (b.config as Rec | undefined)?.uuid as string;
const infoOf = (b: Rec) => (Array.isArray(b.bean_information) ? (b.bean_information as Rec[]) : []);
const read = (bean: Rec, c: Column): unknown => (c.origin ? infoOf(bean)[0]?.[c.key] : bean[c.key]);

// A BQ value as compared and shown; null is blank.
function plain(kind: Kind, v: unknown): string | number | boolean | null {
  if (kind === 'bool') return v === true;
  if (kind === 'date') return bcRoastDate(v);
  if (kind === 'num') return bqBlank(v) ? null : (v as number);
  const s = String(v ?? '').trim();
  return s === '' || s === 'UNKNOWN' ? null : s;
}
const MIX: Record<string, string> = { BLEND: 'Blend', SINGLE_ORIGIN: 'Single origin' };
const show = (c: Column, v: string | number | boolean | null): string | null =>
  v === null ? null : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : ((c.field === 'blend' && MIX[v]) || String(v));

function differs(c: Column, site: unknown, bean: Rec): boolean {
  const bq = read(bean, c);
  if (same(c.kind, site, bq)) return false;
  if (c.kind === 'num' && bqBlank(site) && bqBlank(bq)) return false;
  if (c.fillOnly && !bqBlank(bq)) return false;
  // The site's 0 may only be its default, so it doesn't fill a blank mix.
  return !(c.field === 'blend' && site === 'SINGLE_ORIGIN' && plain('str', bq) === null);
}

// What a value says, without how it is written: case, spacing, punctuation, emoji, thousands commas and an elevation's
// unit don't count. Two numbers stay apart ("1.5" and "15", "74, 110" and "74110"), and + # % mean something.
function bare(c: Column, v: unknown): string {
  let s = String(v ?? '').normalize('NFKC').toLowerCase().replace(/(?<=\d),(?=\d{3}(?!\d))/g, '');
  if (c.field === 'elevation') s = s.replace(/(?<=\d)\s*(masl|m|meters|metres)(?![a-z])/g, '');
  return s.replace(/(?<=\d)[^\p{L}\p{N}\p{M}+#%]+(?=\d)/gu, (gap) => (gap === '.' ? '.' : '-'))
    .replace(/(?!(?<=\d)[.-](?=\d))[^\p{L}\p{N}\p{M}+#%]|\p{Variation_Selector}/gu, '');
}
// A link is never only formatting: its punctuation is part of the address.
const formatOnly = (c: Column, site: unknown, beans: Rec[]): boolean =>
  c.kind === 'str' && c.field !== 'product_url' && c.field !== 'blend' && bare(c, site) !== ''
  && beans.every((b) => bare(c, read(b, c)) === bare(c, site));

// The spec's defaults (section 5); `beans` are the ones that differ.
function byDefault(c: Column, site: unknown, beans: Rec[]): boolean {
  if (formatOnly(c, site, beans)) return false;
  if (c.origin) return !beans.some((b) => infoOf(b).length > 1);
  if (c.field === 'amount_g' || c.field === 'cost') return beans.every((b) => bqBlank(b[c.key]));
  if (c.field === 'status' || c.field === 'decaf') return site !== false;
  if (c.field === 'blend') return site !== 'SINGLE_ORIGIN';
  return true;
}

const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);
// What a download must still match: every row's values (sig) and tick.
const listOf = (picks: Pick[]) => hash(picks.map((p) => [p.key, p.sig, p.ticked]).sort());
// 10:00 UTC is the same calendar day from UTC-10 to UTC+13. bqPatch writes midnight in one zone, which shows as the
// day before to anyone west of it.
const dateValue = (day: unknown) => `${day as string}T10:00:00.000Z`;
const DATES = FIELDS.filter((f) => f.kind === 'date');

type Write = { uuid: string; column: Column; value: unknown };
// sig: what the page sends back; choice: what a saved tick holds for. unwanted: a new coffee the person unticked before.
type Item = { coffeeId: number; field: string; key: string; sig: string; choice: string; def: boolean; ticked: boolean; unwanted: boolean };
type Change = Item & { format: boolean; label: string; from: string | null; to: string; writes: Write[] };
type Addition = Item & { coffee: ExportedCoffee; uuid: string; looksLike: string | null };
type ExportedCoffee = PatchCoffee & { slug: string; created_at: string };
type Loaded = {
  exportedAt: string;
  bq: Awaited<ReturnType<typeof readBqExport>>;
  coffees: { coffee: PatchCoffee & { slug: string }; parts: number; rows: Change[] }[];
  added: Addition[];
  notes: string[];
};

// Everything after the two reads is synchronous, so a save can't be built on one state and written over another.
async function load(db: DatabaseSync, id: number): Promise<Loaded | null> {
  const kept = await readKept(id);
  if (!kept) return null;
  const bq = await readBqExport(kept.zip);
  const beans = new Map((bq.main.BEANS as Rec[]).map((b): [string, Rec] => [uuidOf(b), b]));
  const coffees = db.prepare(
    `SELECT c.*, rn.name AS roast_level, c.roast_degrees AS degrees_of_roast, NULL AS bean_uuid, NULL AS photo
     FROM coffees c LEFT JOIN roast_names rn ON rn.degrees = c.roast_degrees
     ORDER BY c.roaster COLLATE NOCASE, c.coffee_name COLLATE NOCASE, c.id`
  ).all() as unknown as ExportedCoffee[];
  const linksOf = new Map<number, string[]>();
  const linked = new Set<string>();
  for (const l of db.prepare(`SELECT id, coffee_id FROM beanconqueror_beans WHERE coffee_id IS NOT NULL ORDER BY id`)
    .all() as { id: string; coffee_id: number }[]) {
    linksOf.set(l.coffee_id, [...(linksOf.get(l.coffee_id) ?? []), l.id]);
    linked.add(l.id);
  }
  const unlinked = [...beans].filter(([u]) => !linked.has(u)).map(([, b]) => b);
  const imported = new Set((db.prepare(`SELECT id FROM beanconqueror_beans`).all() as { id: string }[]).map((r) => r.id));
  const groups = Map.groupBy(beans.values(), (b) => String(b.frozenGroupId ?? ''));
  const choices = new Map((db.prepare(`SELECT coffee_id, field, sig, ticked FROM bq_export_choices`)
    .all() as { coffee_id: number; field: string; sig: string; ticked: number }[]).map((r) => [`${r.coffee_id}:${r.field}`, r]));
  const item = (coffeeId: number, field: string, choice: string, def: boolean, sig = choice): Item => {
    const key = `${coffeeId}:${field}`;
    const saved = choices.get(key);
    // An unwanted new coffee stays unwanted, look-alike or not; any other choice holds only for the values it was made on.
    const unwanted = field === 'new' && saved?.ticked === 0;
    const ticked = unwanted ? false : saved?.sig === choice ? saved.ticked === 1 : def;
    return { coffeeId, field, key, sig, choice, def, unwanted, ticked };
  };
  const names = getRoastNames(db);
  const levelName = (degrees: unknown) => names.find((n) => Math.abs(n.degrees - (degrees as number)) < 0.005)?.name;

  const out: Loaded = { exportedAt: kept.exportedAt, bq, coffees: [], added: [], notes: [] };
  for (const coffee of coffees) {
    const label = `${coffee.coffee_name} (${coffee.roaster})`;
    // A date that isn't a real day is never written: it is dropped here, for changes and new beans alike.
    for (const f of DATES) {
      const day = f.get(coffee) as string | null;
      if (!day || isDay(day)) continue;
      out.notes.push(`${label} has a ${LABELS[f.keep].toLowerCase()} that isn't a real date, so it isn't exported.`);
      (coffee as unknown as Rec)[f.keep] = null;
    }
    const links = linksOf.get(coffee.id) ?? [];
    const parts = links.filter((u) => beans.has(u)).map((u) => beans.get(u)!);
    if (links.length && !parts.length) {
      out.notes.push(`${label} is not exported: its linked bean isn't in the kept BQ export.`);
      continue;
    }
    let uuid = coffeeBeanUuid(coffee.id);
    if (!links.length) {
      // A bean with that uuid and older than the coffee was a deleted coffee's: this one gets its second uuid.
      const unix = (beans.get(uuid)?.config as Rec | undefined)?.unix_timestamp;
      const gone = beans.has(uuid)
        ? typeof unix === 'number' && !madeSince(unix, coffee.created_at)
        : imported.has(uuid); // a new bean would overwrite that row here, and not link
      if (gone) uuid = coffeeBeanUuid(coffee.id, coffee.created_at);
      if (beans.has(uuid)) {
        out.notes.push(`${label} is not exported: its own bean is in BQ but isn't linked to it here.`);
        continue;
      }
    }
    if (!links.length) {
      const match = looksLike(coffee, unlinked)[0];
      const choice = match ? 'new-like' : 'new';
      // A new bean's choice holds through edits, but a list made before one is stale.
      const values = [coffee.roaster, ...FIELDS.map((f) => f.get(coffee)), ...ORIGIN.map(([f]) => coffee[f as keyof PatchCoffee])];
      out.added.push({ ...item(coffee.id, 'new', choice, !match, `${choice}:${hash(values)}`), coffee, uuid, looksLike: match ? String(match.name) : null });
      continue;
    }
    // BQ splits a frozen bag's totals over its parts, so they are never written back onto one.
    const split = links.length > 1 || parts.some((p) => p.frozenGroupId && groups.get(String(p.frozenGroupId))!.length > 1);
    const rows: Change[] = [];
    for (const column of COLUMNS) {
      if (split && PER_PORTION.includes(column.field)) continue;
      const site = column.get(coffee);
      if (site === null || site === undefined || String(site).trim() === '') continue;
      const changed = parts.filter((p) => differs(column, site, p));
      if (!changed.length) continue;
      const def = byDefault(column, site, changed);
      const sig = hash([site, parts.map((p) => plain(column.kind, read(p, column))), def]);
      const from = plain(column.kind, read(changed[0], column));
      const value = column.kind === 'date' ? dateValue(site) : fieldValue(column.kind, site);
      let shownFrom = show(column, from);
      let to = show(column, typeof site === 'string' ? site.trim() : (site as number | boolean))!;
      if (column.field === 'roast_level') {
        const name = from === null ? undefined : levelName(from);
        // With half steps rounded two numbers share a name, so both sides then say their number.
        const same = name === coffee.roast_level;
        shownFrom = same ? `${name} (${from})` : (name ?? shownFrom);
        to = same ? `${name} (${site})` : coffee.roast_level!;
      }
      rows.push({
        ...item(coffee.id, column.field, sig, def),
        format: formatOnly(column, site, changed),
        label: LABELS[column.field],
        from: shownFrom,
        to,
        writes: changed.map((p) => ({ uuid: uuidOf(p), column, value }))
      });
    }
    if (rows.length) out.coffees.push({ coffee, parts: parts.length, rows });
  }
  return out;
}

const itemsOf = (l: Loaded): Item[] => [...l.coffees.flatMap((c) => c.rows), ...l.added];

/** What a download made now would hold, for /admin and the command line. Null: nothing kept. */
export async function exportSummary(db: DatabaseSync, id: number): Promise<{ exportedAt: string; changes: number; newBeans: number } | null> {
  const l = await load(db, id);
  return l && { exportedAt: l.exportedAt, ...counts(itemsOf(l)) };
}

/** Null: nothing kept. */
export async function exportView(db: DatabaseSync, id: number, now = new Date()): Promise<ExportView | null> {
  const l = await load(db, id);
  if (!l) return null;
  // "Hide cost data" covers this page too: the change can still be ticked, without its prices.
  const price = hiddenCosts(db).backlog ? (r: Change, v: string | null) => (r.field === 'cost' && v !== null ? 'hidden' : v) : (_: Change, v: string | null) => v;
  const who = (c: PatchCoffee & { slug: string }) => ({ id: c.id, slug: c.slug, name: c.coffee_name, roaster: c.roaster });
  return {
    exportedAt: l.exportedAt,
    stale: l.exportedAt < localStamp(new Date(now.getTime() - 86_400_000).toISOString(), getBrewingZone(db)),
    coffees: l.coffees.map(({ coffee, parts, rows }): ExportCoffee => ({
      ...who(coffee), parts,
      rows: rows.map((r) => ({ key: r.key, label: r.label, from: price(r, r.from), to: price(r, r.to)!, sig: r.sig, ticked: r.ticked, format: r.format }))
    })),
    newBeans: l.added.map(({ coffee, key, sig, ticked, looksLike }): ExportNew => ({ ...who(coffee), key, sig, ticked, looksLike })),
    notes: l.notes
  };
}

const isPick = (p: unknown): p is Pick => {
  const x = p as Partial<Pick> | null;
  return typeof x?.key === 'string' && typeof x.sig === 'string' && typeof x.ticked === 'boolean';
};

/**
 * `picks` is every row of the list the person saw, as sent by the browser. Stores the ones that differ from their default
 * (and keeps an unwanted new coffee). `list` goes to buildExport, so it refuses if anything moved in between.
 */
export async function saveChoices(db: DatabaseSync, id: number, picks: unknown): Promise<{ changes: number; newBeans: number; list: string }> {
  const l = await load(db, id);
  if (!l) throw new ExportError(NO_EXPORT);
  const items = new Map(itemsOf(l).map((i) => [i.key, i]));
  if (!Array.isArray(picks) || !picks.every(isPick) || picks.length !== items.size
    || new Set(picks.map((p) => p.key)).size !== items.size || picks.some((p) => items.get(p.key)?.sig !== p.sig)) {
    throw new ExportError(STALE);
  }
  const insert = db.prepare(`INSERT INTO bq_export_choices (coffee_id, field, sig, ticked) VALUES (?, ?, ?, ?)`);
  db.exec('BEGIN');
  try {
    db.exec(`DELETE FROM bq_export_choices`);
    for (const p of picks) {
      const i = items.get(p.key)!;
      if (p.ticked !== i.def || (i.unwanted && !p.ticked)) insert.run(i.coffeeId, i.field, i.choice, Number(p.ticked));
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return { ...counts(picks), list: listOf(picks) };
}

/** The kept export with the ticked changes (saved choices, else defaults) and nothing else. */
export async function buildExport(
  db: DatabaseSync, id: number, list?: string
): Promise<{ zip: Uint8Array; changes: number; newBeans: number }> {
  const l = await load(db, id);
  if (!l) throw new ExportError(NO_EXPORT);
  if (list !== undefined && list !== listOf(itemsOf(l))) throw new ExportError(STALE);
  const n = counts(itemsOf(l));
  if (!n.changes && !n.newBeans) throw new ExportError('Nothing is selected to export.');
  const patches = new Map<string, BeanPatch>();
  for (const row of l.coffees.flatMap((c) => c.rows).filter((r) => r.ticked)) {
    for (const { uuid, column, value } of row.writes) {
      const p = patches.get(uuid) ?? { uuid, set: {}, origin: {} };
      patches.set(uuid, p);
      if (column.origin) p.origin![column.key as keyof BeanOriginPatch] = value as string;
      else p.set![column.key] = value;
    }
  }
  const now = Math.floor(Date.now() / 1000);
  const added = l.added.filter((a) => a.ticked).map(({ coffee, uuid }) => {
    const bean = newBean(coffee, now);
    (bean.config as Rec).uuid = uuid;
    for (const f of DATES) if (f.get(coffee)) bean[f.key] = dateValue(f.get(coffee));
    return bean;
  });
  const plan: PatchPlan = { beans: [...patches.values()], newBeans: added };
  const zip = await rewriteZip(l.bq.zip, l.bq.entries(applyPatchPlan(l.bq.main, plan).main));
  return { zip, ...n };
}
