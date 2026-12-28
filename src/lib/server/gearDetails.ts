import type { DatabaseSync } from 'node:sqlite';
import { COMMON_FIELDS, KIND_FIELDS, TOOL_KINDS, type GearKind, type GearValues } from '#lib/gear.ts';
import { imgBase } from './db.ts';
import { BREWER_LABEL } from '../insightsUrl.ts';
import { loadBrewTypeOverrides, type ToolKind } from './brewGear.ts';

export interface GearDetail {
  kind: GearKind; name: string; values: GearValues; imageUrl: string | null;
  imageCopy: string | null; imageFill: string | null; createdAt: string; updatedAt: string;
  own?: number; // 1: the account's own row, not a shared default
}

export function getGearDetails(db: DatabaseSync): GearDetail[] {
  const rows = db.prepare(
    `SELECT EXISTS (SELECT 1 FROM main.gear_details m WHERE m.kind = g.kind AND m.name = g.name) AS own, g.kind, g.name, g.fields, g.image_url AS imageUrl, g.created_at AS createdAt, g.updated_at AS updatedAt,
            (SELECT '${imgBase()}/gear/' || ic.file FROM image_copies ic WHERE ic.url = g.image_url AND ic.kind = 'gear') AS imageCopy,
            (SELECT fill FROM image_fills f WHERE f.url = g.image_url) AS imageFill
     FROM gear_details g`
  ).all() as (Omit<GearDetail, 'values'> & { fields: string })[];
  // Brew type is per account: a brewType key in a stored card is ignored, a dripper's comes from brewer_types.
  const types = loadBrewTypeOverrides(db);
  const out = rows.map(({ fields, ...r }) => {
    const { brewType: _stale, ...values } = JSON.parse(fields) as GearValues;
    const t = r.kind === 'dripper' ? types.get(r.name) : undefined;
    return { ...r, values: t ? { ...values, brewType: BREWER_LABEL[t] } : values };
  });
  // A dripper whose only setting is Brew type has no gear_details row (an empty card is deleted): give it a bare card.
  const have = new Set(out.filter((d) => d.kind === 'dripper').map((d) => d.name));
  for (const [name, t] of types) if (!have.has(name)) {
    const { u } = db.prepare(`SELECT updated_at u FROM brewer_types WHERE name = ?`).get(name) as { u: string };
    out.push({ kind: 'dripper', name, values: { brewType: BREWER_LABEL[t] }, imageUrl: null, imageCopy: null, imageFill: null, createdAt: u, updatedAt: u });
  }
  return out;
}

// A burr set's card: the account's own before a shared one; within each, the burrs card, else the newest under another tool
// kind. Cut to the fields a burr set has.
export function burrCard(details: readonly GearDetail[], name: string): GearDetail | undefined {
  const fields = new Set([...COMMON_FIELDS, ...KIND_FIELDS.burrs].map((f) => f.key));
  const cards = details.filter((d) => d.name === name && (TOOL_KINDS as readonly string[]).includes(d.kind));
  const card = cards.sort((a, b) => Number(b.own) - Number(a.own) || Number(b.kind === 'burrs') - Number(a.kind === 'burrs') || b.updatedAt.localeCompare(a.updatedAt))[0];
  return card && { ...card, values: Object.fromEntries(Object.entries(card.values).filter(([k]) => fields.has(k))) };
}

// Upsert; nothing to store (no values, no image) removes the row. created_at is set once, updated_at on every save.
export function saveGearDetails(
  db: DatabaseSync, d: { kind: GearKind; name: string; values: GearValues; imageUrl: string | null }, now = new Date()
): void {
  if (!Object.keys(d.values).length && !d.imageUrl) {
    db.prepare(`DELETE FROM main.gear_details WHERE kind = ? AND name = ?`).run(d.kind, d.name);
    return;
  }
  const at = now.toISOString();
  db.prepare(
    `INSERT INTO main.gear_details (kind, name, fields, image_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(kind, name) DO UPDATE SET fields = excluded.fields, image_url = excluded.image_url, updated_at = excluded.updated_at`
  ).run(d.kind, d.name, JSON.stringify(d.values), d.imageUrl, at, at);
}

// Every tool kind is one kind here: a tool with no stored kind has it worked out on each load, so it can change under the row.
const ownKind = (kind: string) => ((TOOL_KINDS as readonly string[]).includes(kind) ? 'tool' : kind);
export const ownKey = (kind: string, name: string) => `${ownKind(kind)}\0${name}`;
// The ownKey of each piece of gear this account no longer owns. `db` is always the account db, never shared.db.
export const loadDisowned = (db: DatabaseSync): Set<string> =>
  new Set((db.prepare(`SELECT kind, name FROM gear_disowned`).all() as { kind: string; name: string }[]).map((r) => ownKey(r.kind, r.name)));

export function setOwned(db: DatabaseSync, kind: GearKind, name: string, owned: boolean, now = new Date()): void {
  if (owned) db.prepare(`DELETE FROM gear_disowned WHERE kind = ? AND name = ?`).run(ownKind(kind), name);
  else db.prepare(`INSERT OR IGNORE INTO gear_disowned (kind, name, updated_at) VALUES (?, ?, ?)`).run(ownKind(kind), name, now.toISOString());
}

export function storeToolKind(db: DatabaseSync, name: string, kind: ToolKind, now = new Date()): void {
  db.prepare(`INSERT INTO tool_kinds (name, kind, updated_at) VALUES (?, ?, ?)
              ON CONFLICT(name) DO UPDATE SET kind = excluded.kind, updated_at = excluded.updated_at`).run(name, kind, now.toISOString());
}

// Moves the newest card `name` has under another tool kind (and its image) onto `kind`, replacing any row already there.
export function moveToolCard(gearDb: DatabaseSync, name: string, kind: ToolKind): void {
  const others = TOOL_KINDS.filter((k) => k !== kind);
  const from = gearDb.prepare(`SELECT kind FROM main.gear_details WHERE name = ? AND kind IN (${others.map(() => '?').join(',')}) ORDER BY updated_at DESC LIMIT 1`)
    .get(name, ...others) as { kind: string } | undefined;
  if (!from) return;
  gearDb.prepare(`DELETE FROM main.gear_details WHERE kind = ? AND name = ?`).run(kind, name);
  gearDb.prepare(`UPDATE main.gear_details SET kind = ? WHERE kind = ? AND name = ?`).run(kind, from.kind, name);
}

// Switches a Bean Conqueror tool between any two tool kinds: stores the choice, then moves the gear row (and its image) to the
// new kind, replacing any row already there. A rerun changes nothing.
// gearDb is where the gear row lives: the account db, or shared.db when the owner edits the shared default.
export function setToolKind(db: DatabaseSync, name: string, kind: ToolKind, now = new Date(), gearDb: DatabaseSync = db): void {
  const tx = (d: DatabaseSync, fn: () => void) => {
    d.exec('BEGIN');
    try {
      fn();
      d.exec('COMMIT');
    } catch (err) {
      d.exec('ROLLBACK');
      throw err;
    }
  };
  const moveGear = () => moveToolCard(gearDb, name, kind);
  const store = () => storeToolKind(db, name, kind, now);
  if (gearDb === db) return tx(db, () => { store(); moveGear(); });
  // ponytail: two transactions (two files), so a crash between them leaves the kind stored and the shared row unmoved; a rerun fixes it.
  tx(db, store);
  tx(gearDb, moveGear);
}
