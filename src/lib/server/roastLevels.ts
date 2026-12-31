import type { DatabaseSync } from 'node:sqlite';
import type { RoastLevelRow } from '../types';
import { DEFAULT_ROAST_LEVELS, checkedSteps, nameErrors, nameProblem, type HalfSteps, type RoastNames } from '../roastLevels.ts';

const HALF_KEY = 'roast_half_steps';
const OFF_MODES = ['up', 'down', 'keep'] as const;
// Spellings that were imported before the list settled.
const OLD_SPELLINGS = [{ roast_level: 'Light/Med', degrees_of_roast: 3 }, { roast_level: 'Med/Light', degrees_of_roast: 3.5 }];

// A coffee's row of the account's level names, by its stored number. The coffees table is `c`.
export const ROAST_JOIN = `LEFT JOIN roast_names rn ON rn.degrees = c.roast_degrees`;

/** On until turned off; an unexpected stored value is on (as the roast_names view reads it). */
export function getHalfSteps(db: DatabaseSync): HalfSteps {
  const row = db.prepare(`SELECT value FROM app_meta WHERE key = ?`).get(HALF_KEY) as { value: string } | undefined;
  return OFF_MODES.find((m) => m === row?.value) ?? 'on';
}

export const storedLevels = (db: DatabaseSync) =>
  db.prepare(`SELECT roast_level, degrees_of_roast FROM roast_levels ORDER BY degrees_of_roast`).all() as unknown as RoastLevelRow[];

/** What a picker offers: all 11, or the 6 whole steps when half steps are off. */
export function getRoastLevels(db: DatabaseSync): RoastLevelRow[] {
  const half = getHalfSteps(db);
  return storedLevels(db).filter((l) => half === 'on' || Number.isInteger(l.degrees_of_roast));
}

export function getRoastNames(db: DatabaseSync): RoastNames {
  return db.prepare(`SELECT degrees, shown, name FROM roast_names ORDER BY degrees`).all() as unknown as RoastNames;
}

/** The settings card: stored names, and how many coffees sit on each exact step (the card totals by mode itself). */
export function getRoastCard(db: DatabaseSync): { half: HalfSteps; levels: { degrees: number; name: string; coffees: number }[] } {
  const counts = new Map(
    (db.prepare(`SELECT roast_degrees AS step, COUNT(*) AS n FROM coffees GROUP BY roast_degrees`)
      .all() as { step: number | null; n: number }[]).map((r) => [r.step, r.n])
  );
  return {
    half: getHalfSteps(db),
    levels: storedLevels(db).map((l) => ({ degrees: l.degrees_of_roast, name: l.roast_level, coffees: counts.get(l.degrees_of_roast) ?? 0 }))
  };
}

// A savepoint, not BEGIN: it nests inside a caller's transaction.
function atomic(db: DatabaseSync, fn: () => void): void {
  db.exec('SAVEPOINT roast_levels');
  try {
    fn();
    db.exec('RELEASE roast_levels');
  } catch (e) {
    db.exec('ROLLBACK TO roast_levels; RELEASE roast_levels');
    throw e;
  }
}

/** Saves names (absent steps keep theirs) and the half-step mode; returns why not, or null. */
export function saveRoastLevels(db: DatabaseSync, names: Map<number, string>, half: HalfSteps): string | null {
  if (half !== 'on' && !OFF_MODES.includes(half)) return 'Unknown half-step choice';
  const all = new Map(storedLevels(db).map((l) => [l.degrees_of_roast, (names.get(l.degrees_of_roast) ?? l.roast_level).trim()]));
  const [error] = nameErrors(all, half).values();
  if (error) return error;
  // Hidden names may repeat a shown one, but must still be names.
  for (const name of all.values()) {
    const problem = nameProblem(name);
    if (problem) return problem;
  }
  atomic(db, () => {
    const rename = db.prepare(`UPDATE roast_levels SET roast_level = ? WHERE degrees_of_roast = ? AND roast_level IS NOT ?`);
    for (const [degrees, name] of all) rename.run(name, degrees, name);
    if (half === 'on') db.prepare(`DELETE FROM app_meta WHERE key = ?`).run(HALF_KEY);
    else db.prepare(`INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(HALF_KEY, half);
    // The text copies follow their numbers; updated_at stays (nothing about the coffee changed).
    db.exec(`UPDATE coffees SET roast_level = n.name FROM roast_names n
      WHERE n.degrees = coffees.roast_degrees AND coffees.roast_level IS NOT n.name`);
  });
  return null;
}

/** A shown level name (any case) as its step, else null. */
export function resolveRoast(db: DatabaseSync, name: string | null): number | null {
  const t = name?.trim().toLowerCase();
  return getRoastNames(db).find((n) => n.name.toLowerCase() === t)?.shown ?? null;
}

/**
 * Makes coffees.roast_degrees agree with the text copy wherever the text isn't the shown name of the number: the first
 * conversion, and levels saved by the previous release after a rollback. The text wins. Writes nothing when they agree.
 */
export function syncRoastLevels(db: DatabaseSync, logUnmatched = true): void {
  const half = getHalfSteps(db);
  const shownName = new Map(getRoastNames(db).map((n) => [n.degrees, n.name]));
  const stored = storedLevels(db);
  const shown = new Set(checkedSteps(half));
  // Match order: the account's shown steps, its hidden ones, the default names, the old spellings.
  const candidates = [
    ...stored.filter((l) => shown.has(l.degrees_of_roast)),
    ...stored.filter((l) => !shown.has(l.degrees_of_roast)),
    ...DEFAULT_ROAST_LEVELS,
    ...OLD_SPELLINGS
  ];
  const rows = db.prepare(`SELECT id, roast_level AS text, roast_degrees AS degrees FROM coffees`).all() as
    { id: number; text: string | null; degrees: number | null }[];
  const unmatched = new Set<string>();
  atomic(db, () => {
    const set = db.prepare(`UPDATE coffees SET roast_degrees = ?, roast_level = ? WHERE id = ?`);
    for (const row of rows) {
      const t = row.text?.trim().toLowerCase();
      const current = row.degrees === null ? undefined : shownName.get(row.degrees);
      let degrees = row.degrees;
      let text = row.text;
      if (!t) degrees = null;
      else if (current?.toLowerCase() === t) text = current;
      else {
        degrees = candidates.find((c) => c.roast_level.toLowerCase() === t)?.degrees_of_roast ?? null;
        if (degrees === null) unmatched.add(row.text!);
        else text = shownName.get(degrees)!;
      }
      if (degrees !== row.degrees || text !== row.text) set.run(degrees, text, row.id);
    }
  });
  if (logUnmatched && unmatched.size) console.warn(`Roast levels not recognised, left as text: ${[...unmatched].join(', ')}`);
}
