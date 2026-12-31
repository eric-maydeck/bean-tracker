// A grinder's burr sets and dated default, keyed by its raw BQ name. `db` is always the account db, never shared.db.
import type { DatabaseSync } from 'node:sqlite';
import { defaultOn, stockListed, tidy, withoutSet, type BurrDefault, type GrinderBurrs } from '#lib/burrHistory.ts';
import { KIND_LABEL, parseGearValues, TOOL_KINDS, type GearKind, type GearValues } from '#lib/gear.ts';
import { bqToolNames, loadToolKinds, splitTools, type ToolKind } from './brewGear.ts';
import { burrCard, getGearDetails, loadDisowned, moveToolCard, ownKey, saveGearDetails, setOwned, setToolKind, storeToolKind } from './gearDetails.ts';
import { isDay, localDateTime } from '../localDate.ts';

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

export function loadGrinderBurrs(db: DatabaseSync, kinds = loadToolKinds(db)): Map<string, GrinderBurrs & { ticked: string[] }> {
  const out = new Map([...loadSaved(db)].map(([name, g]) => [name, { ...g, ticked: [] as string[] }]));
  const rows = db.prepare(
    `SELECT DISTINCT g.name AS grinder, t.name AS tool FROM beanconqueror_brews b
     JOIN beanconqueror_grinders g ON g.id = b.mill_id
     JOIN beanconqueror_brew_tools bt ON bt.brew_uuid = b.bc_uuid
     JOIN beanconqueror_method_tools t ON t.uuid = bt.tool_uuid
     WHERE g.name IS NOT NULL`
  ).all() as { grinder: string; tool: string }[];
  for (const r of rows) for (const name of splitTools(r.tool)) {
    if (kinds.get(name) !== 'burrs') continue;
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

// The Burrs picker's choices (null = stock) and its starting one: the latest brew's set, unless the default in force
// today was saved after it (the person has just said what is in the grinder).
export function burrChoices(db: DatabaseSync, grinder: string | null,
  brews: readonly { grinder: string | null; burrs?: string[]; localTime: string }[], today: string): { options: (string | null)[]; start: string | null } {
  const g = grinder === null ? undefined : loadGrinderBurrs(db).get(grinder);
  if (!g?.sets.length) return { options: [], start: null };
  const mine = brews.filter((b) => b.grinder === grinder);
  const disowned = loadDisowned(db);
  const options: (string | null)[] = g.sets.filter((s) => !disowned.has(ownKey('burrs', s)));
  if (stockListed(g.history) && (defaultOn(g.history, today) === null || mine.some((b) => !b.burrs?.length))) options.push(null);
  const last = mine.reduce<(typeof mine)[number] | null>((a, b) => (!a || b.localTime > a.localTime ? b : a), null);
  const now = rowsOf(db, grinder!).history.findLast((e) => e.from_date <= today); // '' (from the beginning) sorts first
  const fallback = now?.burrs ?? null;
  // localTime is wall time in the brewing zone, saved_at a UTC instant: compare them as wall times, to the minute.
  const start = last && !(now && localDateTime(now.saved_at) > last.localTime.slice(0, 16)) ? (last.burrs?.[0] ?? null) : fallback;
  // Nothing to offer (the only set is no longer owned): keep the start, or all the grinder's brews drop out.
  return { options, start: !options.length || options.includes(start) ? start : options.includes(fallback) ? fallback : options[0] ?? null };
}

const setName = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s.length >= 1 && s.length <= 200 ? s : null;
};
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

// Every burr set there is: a tool of that kind (typed in by hand too), or one a grinder holds.
export function burrSetNames(db: DatabaseSync, kinds = loadToolKinds(db), grinders = loadGrinderBurrs(db, kinds)): string[] {
  const tools = [...kinds].filter(([, k]) => k === 'burrs').map(([name]) => name);
  return [...new Set([...tools, ...[...grinders.values()].flatMap((g) => g.sets)])];
}

export interface BurrEdit {
  burrs: GrinderBurrs | null;
  added: { name: string; values: GearValues; prefill: GearValues }[]; // `newSets`
  restore: [string, GrinderBurrs][]; // grinder -> what it had (Undo)
}

const unreadable = { error: "Couldn't read the burr sets" };
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

// The burr fields of a gear save (`burrs`, `newSets`, `restore`), checked in full before anything is written.
export function parseBurrEdit(db: DatabaseSync, kind: GearKind, grinder: string, body: Record<string, unknown>, today: string): BurrEdit | { error: string } {
  if (body.burrs !== undefined && kind !== 'grinder') return { error: 'Only a grinder holds burr sets' };
  let burrs: GrinderBurrs | null = null;
  if (body.burrs !== undefined) {
    const parsed = parseGrinderBurrs(body.burrs, today);
    if ('error' in parsed) return parsed;
    burrs = parsed;
  }
  const added = new Map<string, { values: GearValues; prefill: GearValues }>();
  if (body.newSets !== undefined) {
    if (!Array.isArray(body.newSets)) return unreadable;
    for (const raw of body.newSets as unknown[]) {
      const { name: rawName, values, prefill = {} } = (raw ?? {}) as { name?: unknown; values?: unknown; prefill?: unknown };
      const name = typeof rawName === 'string' ? rawName.trim() : '';
      if (!name) return { error: 'Name is required' };
      if (name.length > 200) return { error: 'Name is too long (200 characters at most)' };
      const parsed = parseGearValues('burrs', values);
      if ('error' in parsed) return parsed;
      const filled = parseGearValues('burrs', prefill);
      if ('error' in filled) return filled;
      if (!burrs?.sets.includes(name)) return unreadable;
      added.set(name, { values: parsed.values, prefill: filled.values });
    }
  }
  if (burrs) {
    const kinds = loadToolKinds(db), grinders = loadGrinderBurrs(db, kinds), tools = bqToolNames(db);
    const known = new Set(burrSetNames(db, kinds, grinders));
    for (const s of burrs.sets) {
      const k = kinds.get(s) ?? 'filter';
      if (tools.has(s) && k !== 'burrs') return { error: `"${s}" is already a ${KIND_LABEL[k].toLowerCase()}` };
      if (!known.has(s) && !added.has(s)) return { error: `"${s}" isn't a burr set` };
    }
    const dropped = grinders.get(grinder)?.ticked.find((s) => !burrs.sets.includes(s));
    if (dropped !== undefined) return { error: `"${dropped}" is ticked on brews with this grinder` };
  }
  const restore: BurrEdit['restore'] = [];
  if (body.restore !== undefined) {
    if (!isObject(body.restore)) return unreadable;
    for (const [name, raw] of Object.entries(body.restore)) {
      if (!name.trim() || name.length > 200) return unreadable;
      const parsed = parseGrinderBurrs(raw, today);
      if ('error' in parsed) return parsed;
      restore.push([name, parsed]);
    }
  }
  return { burrs, added: [...added].map(([name, set]) => ({ name, ...set })), restore };
}

function inTransaction<T>(db: DatabaseSync, fn: () => T): T {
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

// setToolKind to Burr set without moving a card over one already in `cur`: then only the kind. A shared card is not in a
// member's `cur`, so their own card under another kind still moves (over it, not onto it).
export function setKindKeepingCards(db: DatabaseSync, cur: DatabaseSync, name: string, kind: ToolKind, now = new Date()): void {
  if (cur.prepare(`SELECT 1 FROM main.gear_details WHERE kind = ? AND name = ?`).get(kind, name)) storeToolKind(db, name, kind, now);
  else setToolKind(db, name, kind, now, cur);
}

// Writes a gear card and any Kind switch. A switch to or from Burr set onto a kind with its own card puts the typed values on
// that card (its photo stays) and leaves the old one. Only a card in `cur` counts there: a shared default is overridden, not lost.
export function saveCard(db: DatabaseSync, cur: DatabaseSync, card: Parameters<typeof saveGearDetails>[1], toolKind?: ToolKind): void {
  const { kind, name } = card;
  const to = toolKind !== kind && (TOOL_KINDS as readonly string[]).includes(kind) ? toolKind : undefined;
  if (to && (kind === 'burrs' || to === 'burrs')) {
    const there = cur.prepare(`SELECT fields, image_url AS image FROM main.gear_details WHERE kind = ? AND name = ?`).get(to, name) as
      { fields: string; image: string | null } | undefined;
    if (there) {
      saveGearDetails(cur, { kind: to, name, values: { ...JSON.parse(there.fields), ...card.values }, imageUrl: there.image ?? card.imageUrl });
      storeToolKind(db, name, to);
      return;
    }
  }
  // A burr set card always stores its kind (first: with no card of its own, one kept under Filter or another kind moves).
  if (kind === 'burrs' && !to) setKindKeepingCards(db, cur, name, kind);
  saveGearDetails(cur, card);
  if (to) setToolKind(db, name, to, new Date(), cur);
}

// A set added by name. One new to this account (no stored kind) puts the typed values on top of whatever card it has, photo
// kept, and the untouched prefills (the grinder's fields) only into its gaps: its own, one moved from another tool kind, or a copy of a shared one in `cur` (a member's override). One already
// stored keeps its burrs card untouched. The kind is stored last, so each step can be run again after a failure.
function addBurrSet(db: DatabaseSync, cur: DatabaseSync, name: string, values: GearValues, prefill: GearValues, now: Date): void {
  const stored = db.prepare(`SELECT 1 FROM tool_kinds WHERE name = ? AND kind = 'burrs'`).get(name) !== undefined;
  if (stored && burrCard(getGearDetails(db), name)?.kind === 'burrs') return;
  if (!stored && !cur.prepare(`SELECT 1 FROM main.gear_details WHERE kind = 'burrs' AND name = ?`).get(name)) moveToolCard(cur, name, 'burrs');
  const card = burrCard(getGearDetails(db), name);
  const next: GearValues = { ...prefill, ...card?.values, ...values };
  // Only a change is written: an empty save would delete the card, and a member's unchanged copy would hide later shared edits.
  if (Object.entries(next).some(([k, v]) => card?.values[k as keyof GearValues] !== v)) {
    saveGearDetails(cur, { kind: 'burrs', name, values: next, imageUrl: card?.imageUrl ?? null }, now);
  }
  if (!stored) storeToolKind(db, name, 'burrs', now);
}

// Writes a parsed edit. `cur` holds the cards (curationDb()). `drop` is a set that is no longer one; returns what its grinders had.
export function applyBurrEdit(db: DatabaseSync, cur: DatabaseSync, grinder: string, edit: BurrEdit, drop: string | null, now = new Date()) {
  // setToolKind has its own transaction, so it stays outside the one below.
  for (const { name, values, prefill } of edit.added) addBurrSet(db, cur, name, values, prefill, now);
  return inTransaction(db, () => {
    for (const [name, g] of edit.restore) saveGrinderBurrs(db, name, g, now);
    if (edit.burrs) saveGrinderBurrs(db, grinder, edit.burrs, now);
    return drop === null ? undefined : dropBurrSet(db, drop);
  });
}

// Removes a set added by hand (one Bean Conqueror holds no tool for, so no brew ticks it). Null: it can't be removed.
export function removeBurrSet(db: DatabaseSync, cur: DatabaseSync, name: string): Record<string, GrinderBurrs> | null {
  if (bqToolNames(db).has(name) || !burrSetNames(db).includes(name)) return null;
  // The card first: until the rest commits, the set still exists and the removal can be tried again.
  // The owner's card is the shared default other accounts see: it stays.
  if (cur === db) saveGearDetails(cur, { kind: 'burrs', name, values: {}, imageUrl: null });
  return inTransaction(db, () => {
    db.prepare(`DELETE FROM tool_kinds WHERE name = ? AND kind = 'burrs'`).run(name);
    setOwned(db, 'burrs', name, true);
    return dropBurrSet(db, name);
  });
}
