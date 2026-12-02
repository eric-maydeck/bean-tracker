import type { DatabaseSync } from 'node:sqlite';
import { SETTING_FORMATS } from '#lib/gear.ts';
import { getGearDetails } from './gearDetails';
import { bcLocalTime } from './insights/time';
import { brewerType } from './insights/facts';
import { brewGroup } from '#lib/insightsUrl.ts';
import { gearOfRow, loadBrewTypeOverrides, loadToolKinds, splitTools, toolColumns } from './brewGear';
import { sameToolSpelling } from '#lib/filterCatalog.ts';
import { isZeroWater } from '#lib/water.ts';

// The Account page's "Data warnings": BQ brews worth fixing in BQ before re-importing. Computed from the stored
// brews on each load; never blocks or changes an import.
export type ImportWarning = { id: number; at: string; coffee: string | null; method: string | null; grinder: string | null; value: string; reason: string };

type Shape = 'number' | 'dotted';
const NUMBER = /^\d+(\.\d+)?$/, DOTTED = /^\d+\.\d+\.\d+$/;
const shapeOf = (s: string): Shape | null => (NUMBER.test(s) ? 'number' : DOTTED.test(s) ? 'dotted' : null);

type Row = { id: number; at: string; coffee: string | null; method: string | null; mill: string | null; grinder: string | null; setting: string | null; dose: number | null; water: number | null; beverage: number | null;
  style: string | null; tools: string | null; ticked: string | null; mtools: string | null };

export function importWarnings(db: DatabaseSync): ImportWarning[] {
  const rows = db.prepare(
    `SELECT b.id, b.bc_created_at AS at, bean.name AS coffee, m.name AS method, b.mill_id AS mill, g.name AS grinder,
        b.grind_setting AS setting, b.ground_coffee_g AS dose, b.water_amount_g AS water, b.beverage_quantity AS beverage,
        m.preparation_style AS style, m.preparation_tools AS tools, ${toolColumns()}
     FROM beanconqueror_brews b
     LEFT JOIN beanconqueror_beans bean ON bean.id = b.bean_id
     LEFT JOIN beanconqueror_methods m ON m.id = b.preparation_id
     LEFT JOIN beanconqueror_grinders g ON g.id = b.mill_id
     ORDER BY b.bc_created_at DESC, b.id DESC`
  ).all() as unknown as Row[];

  // A grinder's format: its Setting format field when set, else the majority shape of its brews (a tie reads as number).
  const field = new Map(getGearDetails(db).filter((d) => d.kind === 'grinder').map((d) => [d.name, d.values.settingFormat]));
  const counts = new Map<string, Record<Shape, number>>();
  for (const r of rows) {
    const shape = r.mill && r.setting ? shapeOf(r.setting.trim()) : null;
    if (shape) (counts.get(r.mill!) ?? counts.set(r.mill!, { number: 0, dotted: 0 }).get(r.mill!)!)[shape]++;
  }
  const formatOf = (r: Row): Shape | 'custom' | null => {
    const set = field.get(r.grinder ?? '');
    if (set) return set === SETTING_FORMATS[2] ? 'custom' : set === SETTING_FORMATS[1] ? 'dotted' : 'number';
    const c = counts.get(r.mill!);
    return c ? (c.dotted > c.number ? 'dotted' : 'number') : null;
  };

  const kinds = loadToolKinds(db), overrides = loadBrewTypeOverrides(db);
  const latestTick = new Map<string, number>(); // tool name -> index of the newest brew ticking it (rows are newest first)
  const out: ImportWarning[] = [];
  for (const [i, r] of rows.entries()) {
    const warn = (value: string, reason: string) =>
      out.push({ id: r.id, at: bcLocalTime(r.at), coffee: r.coffee, method: r.method, grinder: r.grinder, value, reason });
    if (r.mill) {
      const s = r.setting?.trim() ?? '', shape = shapeOf(s), want = formatOf(r);
      if (!s) warn('blank', 'No grind setting');
      else if (want === 'custom') { /* any text goes */ }
      else if (!shape) warn(s, 'Malformed grind setting');
      else if (want && shape !== want) warn(s, 'Wrong grind format');
    }
    const gear = gearOfRow(r, kinds, overrides), filters = gear.filters;
    const group = brewGroup(brewerType(r.style, overrides.get(gear.dripper ?? '')));
    if (r.method && !filters.length && group === 'filter') warn('blank', 'No filter');
    if (filters.length > 1 && group === 'filter') warn(filters.join(' + '), 'Two filters ticked');
    for (const n of splitTools(r.ticked)) if (!latestTick.has(n)) latestTick.set(n, i);
    if (!r.dose) warn(r.dose == null ? 'blank' : '0g', 'No dose');
    if (group === 'espresso') { if (!r.beverage) warn(r.beverage == null ? 'blank' : '0g', 'No yield'); }
    else if (!r.water && !r.beverage) warn(r.water == null && r.beverage == null ? 'blank' : '0g', 'No water');
  }
  // Spellings of one tool are compared across all methods; the warning sits on the newer of the two tools' latest brews.
  const names = [...latestTick.keys()].sort();
  for (const [x, a] of names.entries())
    for (const b of names.slice(x + 1)) {
      if (a === b || !sameToolSpelling(a, b)) continue;
      const r = rows[Math.min(latestTick.get(a)!, latestTick.get(b)!)];
      out.push({ id: r.id, at: bcLocalTime(r.at), coffee: r.coffee, method: r.method, grinder: r.grinder, value: `${a} / ${b}`, reason: 'Two spellings of one tool' });
    }
  return out;
}

// #198: a live BQ water with no minerals counts in no Stats water chart (GH/KH come from the minerals,
// a stored GH/KH alone doesn't count); a blank distilled/RO name or note means all-zero is real, so no warning.
// An accepted warning stays quiet only while the snapshot taken at accept time still equals the current values.
const WATER_SNAPSHOT = `json_array(calcium, magnesium, sodium, potassium, chloride, sulfate, stored_gh, stored_kh)`;
export const acceptWaterWarning = (db: DatabaseSync, id: string) =>
  db.prepare(`UPDATE beanconqueror_waters SET warning_accepted = ${WATER_SNAPSHOT} WHERE id = ?`).run(id);
export const unacceptWaterWarning = (db: DatabaseSync, id: string) =>
  db.prepare(`UPDATE beanconqueror_waters SET warning_accepted = NULL WHERE id = ?`).run(id);

export function waterWarnings(db: DatabaseSync): { id: string; water: string; reason: string; accepted: boolean }[] {
  const rows = db.prepare(
    `SELECT id, name, note, warning_accepted IS ${WATER_SNAPSHOT} AS accepted, COALESCE(stored_gh, 0) OR COALESCE(stored_kh, 0) AS hardness FROM beanconqueror_waters
     WHERE bc_archived = 0 AND NOT (COALESCE(calcium, 0) OR COALESCE(magnesium, 0) OR COALESCE(sodium, 0) OR COALESCE(potassium, 0)
       OR COALESCE(chloride, 0) OR COALESCE(sulfate, 0))
     ORDER BY name COLLATE NOCASE`
  ).all() as { id: string; name: string; accepted: number; note: string | null; hardness: number }[];
  return rows.filter((w) => w.hardness || !isZeroWater(w.name, w.note)).map((w) => ({
    id: w.id, water: w.name, accepted: !!w.accepted, reason: w.hardness ? 'Water has GH or KH but no minerals' : 'Water added without minerals, GH or KH'
  }));
}
