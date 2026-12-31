// Bean Conqueror's rating scales (one for beans, one for brews): read from each export, or set by the person.
import type { DatabaseSync } from 'node:sqlite';
import { aboveMaxText, BQ_STEPS, fromTen, isOnScale, RATING_MAX, type BqScale } from '../rating.ts';

export type RatingKind = 'bean' | 'brew';
// `highest`: the highest rating as the export has it, 0 for none. Scales saved before it was kept have none.
export type ReadScale = BqScale & { from: 'export' | 'ratings'; suggestFive: boolean; highest?: number };

/** `max` and `step` as in the export's SETTINGS; `ratings` as written there, 0 meaning unrated. */
export function readScale(max: unknown, step: unknown, ratings: number[]): ReadScale {
  const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
  const rated = ratings.filter(positive);
  const highest = rated.reduce((a, b) => Math.max(a, b), 0);
  return {
    max: positive(max) ? max : ([RATING_MAX, 20, 50].find((m) => highest <= m) ?? 100),
    step: positive(step) ? step
      : (BQ_STEPS.find((s) => rated.every((r) => isOnScale(r, { min: 0, max: Infinity, step: s }))) ?? 0.1),
    from: positive(max) ? 'export' : 'ratings',
    suggestFive: !positive(max) && rated.length >= 10 && highest <= 5,
    highest
  };
}

export const BQ_SCALES_KEY = 'bq_rating_scales';
type Saved = Partial<Record<RatingKind, { read: ReadScale; set?: BqScale }>>;

const isScale = (v: BqScale | undefined): boolean =>
  [v?.max, v?.step].every((n) => Number.isFinite(n) && n! > 0);

// Anything saved in another shape is dropped: every reader and the parser go through here.
function saved(db: DatabaseSync): Saved {
  const row = db.prepare(`SELECT value FROM app_meta WHERE key = ?`).get(BQ_SCALES_KEY) as { value: string } | undefined;
  let value: Saved | null = null;
  try {
    value = row ? JSON.parse(row.value) : null;
  } catch {
    // unreadable: as if nothing were saved
  }
  const out: Saved = {};
  for (const kind of ['bean', 'brew'] as const) {
    const { read, set } = value?.[kind] ?? {};
    if (read && isScale(read)) out[kind] = { read, set: isScale(set) ? set : undefined };
  }
  return out;
}

const save = (db: DatabaseSync, v: Saved) =>
  db.prepare(`INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .run(BQ_SCALES_KEY, JSON.stringify(v));

// An account that imported before scales were saved, or never imported.
const UNREAD: BqScale = { max: RATING_MAX, step: 0.5 };

export function getBqScales(db: DatabaseSync) {
  const all = saved(db);
  const one = (kind: RatingKind) => {
    const { read, set } = all[kind] ?? {};
    const { max, step } = set ?? read ?? UNREAD;
    const source: 'export' | 'ratings' | 'you' | 'unread' = set ? 'you' : (read?.from ?? 'unread');
    // Over the maximum in use, a rating counts as the maximum.
    const aboveMax = read?.highest! > max ? read!.highest! : null;
    return { inUse: { max, step }, source, suggestFive: !set && !!read?.suggestFive, aboveMax };
  };
  return { bean: one('bean'), brew: one('brew') };
}

export function bqScaleOverrides(db: DatabaseSync): Partial<Record<RatingKind, BqScale>> {
  const { bean, brew } = saved(db);
  return { bean: bean?.set, brew: brew?.set };
}

/** BQ's own scales as the last import read them, override or not. */
export function bqOwnScales(db: DatabaseSync): Partial<Record<RatingKind, BqScale>> {
  const { bean, brew } = saved(db);
  return { bean: bean?.read, brew: brew?.read };
}

/** What to tell the person about ratings above a maximum; the same sentence for both kinds is said once. */
export function aboveMaxNotes(db: DatabaseSync, ...kinds: RatingKind[]): string[] {
  const scales = getBqScales(db);
  return [...new Set((kinds.length ? kinds : (['bean', 'brew'] as const)).flatMap((kind) => {
    const { aboveMax, inUse, source } = scales[kind];
    return aboveMax === null ? [] : [aboveMaxText(aboveMax, inUse.max, source === 'you')];
  }))];
}

/** No transaction of its own: it lands or rolls back with the import. */
export function saveReadScales(db: DatabaseSync, scales: Record<RatingKind, ReadScale>): void {
  const all = saved(db);
  save(db, { bean: { ...all.bean, read: scales.bean }, brew: { ...all.brew, read: scales.brew } });
}

/**
 * Sets (or with null removes) an override, rescaling that kind's stored ratings. Returns why not, or null.
 * No transaction of its own: the caller owns it, and rolls back when a message comes back.
 */
export function setBqScale(db: DatabaseSync, kind: RatingKind, scale: BqScale | null): string | null {
  const all = saved(db);
  const current = all[kind];
  // Stored ratings were converted from the real scale at import; overriding unread would convert them twice.
  if (!current) return 'Import from Bean Conqueror first, so its scale can be read.';
  if (scale && !(Number.isInteger(scale.max) && scale.max >= 5 && scale.max <= 100)) {
    return 'The maximum must be a whole number from 5 to 100.';
  }
  if (scale && !(BQ_STEPS as readonly number[]).includes(scale.step)) return `The step must be one of ${BQ_STEPS.join(', ')}.`;
  const table = kind === 'bean' ? 'beanconqueror_beans' : 'beanconqueror_brews';
  const from = (current.set ?? current.read).max;
  const to = (scale ?? current.read).max;
  if (scale) {
    const { top } = db.prepare(`SELECT MAX(rating) top FROM ${table}`).get() as { top: number | null };
    const highest = +fromTen(top ?? 0, from).toFixed(2);
    if (highest > scale.max) return `Your highest ${kind} rating is ${highest}, so the maximum can't be below that.`;
  }
  // Capped like the parser's conversion: removing an override can leave a rating above BQ's maximum.
  if (from !== to) db.prepare(`UPDATE ${table} SET rating = MIN(?, rating * ? / ?)`).run(RATING_MAX, from, to);
  save(db, { ...all, [kind]: { read: current.read, set: scale ? { max: scale.max, step: scale.step } : undefined } });
  return null;
}
