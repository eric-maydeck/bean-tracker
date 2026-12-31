// The account's rating settings, and the one place that says what a coffee's rating and comment are.
import type { DatabaseSync } from 'node:sqlite';
import { COMMENT_MAX, customScaleError, isOnScale, offScaleText, ratingInputValue, SCALE_PRESETS, scaleKey, toTen, type BqScale, type Scale } from '../rating.ts';
import { getBqScales, setBqScale, type RatingKind } from './bqScales.ts';

export type RatingSettings = {
  siteOn: boolean;
  scale: 'bq' | '10' | '5' | '100' | 'custom' | null; // null: not picked
  custom: Scale | null;
  zeroIsScore: boolean;
  showOnPages: boolean | null;
  commentsPublic: boolean;
  wins: 'site' | 'bq';
  shownOn: 'bq' | 'site' | 'own';
  // What Export to BQ writes back to the linked beans (#339); 'blank': only where BQ has no rating.
  sendRating: 'off' | 'blank' | 'always';
  sendComment: 'off' | 'append' | 'replace';
  sendZero: 'skip' | 'lowest' | 'note' | 'both';
};

const KEY = 'rating_settings';

// Anything saved in another shape falls back to that field's default.
export function getRatingSettings(db: DatabaseSync): RatingSettings {
  const row = db.prepare(`SELECT value FROM app_meta WHERE key = ?`).get(KEY) as { value: string } | undefined;
  let v: Partial<Record<keyof RatingSettings, unknown>> = {};
  try {
    v = (row && JSON.parse(row.value)) || {};
  } catch {
    // unreadable: as if nothing were saved
  }
  const pick = <T>(value: unknown, allowed: readonly T[], fallback: T): T =>
    allowed.includes(value as T) ? (value as T) : fallback;
  const c = v.custom as Scale | null | undefined;
  return {
    siteOn: pick(v.siteOn, [true, false], false),
    scale: pick<RatingSettings['scale']>(v.scale, ['bq', '10', '5', '100', 'custom'], null),
    custom: c && !customScaleError(c) ? { min: c.min, max: c.max, step: c.step } : null,
    zeroIsScore: pick(v.zeroIsScore, [true, false], false),
    showOnPages: pick<boolean | null>(v.showOnPages, [true, false], null),
    commentsPublic: pick(v.commentsPublic, [true, false], false),
    wins: pick<RatingSettings['wins']>(v.wins, ['site', 'bq'], 'site'),
    shownOn: pick<RatingSettings['shownOn']>(v.shownOn, ['bq', 'site', 'own'], 'bq'),
    sendRating: pick<RatingSettings['sendRating']>(v.sendRating, ['off', 'blank', 'always'], 'off'),
    sendComment: pick<RatingSettings['sendComment']>(v.sendComment, ['off', 'append', 'replace'], 'off'),
    sendZero: pick<RatingSettings['sendZero']>(v.sendZero, ['skip', 'lowest', 'note', 'both'], 'skip')
  };
}

export function saveRatingSettings(db: DatabaseSync, s: RatingSettings): void {
  db.prepare(`INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .run(KEY, JSON.stringify(s));
}

/**
 * Saves the settings and BQ scale overrides together (null removes one, a kind left out is kept).
 * Returns why not, or null.
 */
export function applyRatingSettings(
  db: DatabaseSync, s: RatingSettings, bq: Partial<Record<RatingKind, BqScale | null>>
): string | null {
  if (s.scale === 'custom') {
    const bad = s.custom ? customScaleError(s.custom) : 'Minimum, maximum and step must all be numbers.';
    if (bad) return bad;
  }
  db.exec('BEGIN');
  try {
    saveRatingSettings(db, s);
    for (const kind of ['bean', 'brew'] as const) {
      const refused = bq[kind] === undefined ? null : setBqScale(db, kind, bq[kind]);
      if (refused) {
        db.exec('ROLLBACK');
        return refused;
      }
    }
    db.exec('COMMIT');
    return null;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** The scale the owner enters on, and the ones each kind of rating is shown on. */
export function ratingScales(db: DatabaseSync, s: RatingSettings = getRatingSettings(db)) {
  const hasBq = !!db.prepare(`SELECT 1 FROM beanconqueror_beans UNION ALL SELECT 1 FROM beanconqueror_brews LIMIT 1`).get();
  const bq = getBqScales(db);
  const bean: BqScale = bq.bean.inUse;
  const matched: Scale = { min: 0, ...bean };
  // Not picked: Match BQ with BQ data, else 1-10. A choice that can't apply falls back the same way.
  const fallback = hasBq ? matched : SCALE_PRESETS['10'];
  const site: Scale =
    s.scale === null || s.scale === 'bq' ? fallback
    : s.scale === 'custom' ? (s.custom ?? fallback)
    : SCALE_PRESETS[s.scale];
  const on = !hasBq ? 'site' : s.siteOn ? s.shownOn : 'own';
  const mine: BqScale = { max: site.max, step: site.step };
  const shown: { site: Scale; bean: BqScale; brew: BqScale } = {
    // With site ratings off, BQ's scales are all there is.
    site: hasBq && (!s.siteOn || s.shownOn === 'bq') ? matched : site,
    bean: on === 'site' ? mine : bean,
    brew: on === 'site' ? mine : bq.brew.inUse
  };
  return { site, shown, hasBq };
}

export type Effective<T> = { value: T; source: 'site' | 'bq'; other: T | null };

/** Which of the site's value and BQ's shows. A kept site value is not shown with site ratings off. */
export function effective<T>(site: T | null, bq: T | null, s: Pick<RatingSettings, 'siteOn' | 'wins'>): Effective<T> | null {
  const mine = s.siteOn ? site : null;
  if (mine !== null && (bq === null || s.wins === 'site')) return { value: mine, source: 'site', other: bq };
  return bq === null ? null : { value: bq, source: 'bq', other: mine };
}

export function coffeeRatings(db: DatabaseSync, coffeeIds?: number[]) {
  const s = getRatingSettings(db);
  const zeroCounts = s.zeroIsScore && ratingScales(db, s).site.min === 0;
  const ids = coffeeIds ? [JSON.stringify(coffeeIds)] : [];
  const only = (column: string) => (coffeeIds ? `${column} IN (SELECT value FROM json_each(?))` : '1');

  const bqRating = new Map<number, number>();
  const bqNotes = new Map<number, Set<string>>(); // a set: the portions of a frozen bag carry copies of the same note
  const beans = db
    .prepare(
      `SELECT coffee_id, rating, notes FROM beanconqueror_beans
       WHERE coffee_id IS NOT NULL AND ${only('coffee_id')} ORDER BY bc_created_at, id`
    )
    .all(...ids) as { coffee_id: number; rating: number | null; notes: string | null }[];
  for (const b of beans) {
    if (b.rating! > (bqRating.get(b.coffee_id) ?? 0)) bqRating.set(b.coffee_id, b.rating!);
    const note = b.notes?.trim();
    if (note) bqNotes.set(b.coffee_id, (bqNotes.get(b.coffee_id) ?? new Set()).add(note));
  }

  const coffees = db
    .prepare(`SELECT id, rating, rating_comment FROM coffees WHERE ${only('id')} ORDER BY id`)
    .all(...ids) as { id: number; rating: number | null; rating_comment: string | null }[];
  return new Map(coffees.map((c) => [c.id, {
    rating: effective(c.rating === 0 && !zeroCounts ? null : c.rating, bqRating.get(c.id) ?? null, s),
    comment: effective(c.rating_comment?.trim() || null, [...(bqNotes.get(c.id) ?? [])].join('\n') || null, s)
  }]));
}

/** What the site's rating inputs need, or null with site ratings off. */
export function ratingForm(db: DatabaseSync): { scale: Scale; zeroIsScore: boolean } | null {
  const s = getRatingSettings(db);
  return s.siteOn ? { scale: ratingScales(db, s).site, zeroIsScore: s.zeroIsScore } : null;
}

export type RawRating = { rating: number | null; comment: string | null };

/** The stored values themselves, for the owner only: never send them to a visitor. */
export function rawRatings(db: DatabaseSync, ids?: number[]): Map<number, RawRating> {
  const rows = db
    .prepare(`SELECT id, rating, rating_comment AS comment FROM coffees ${ids ? 'WHERE id IN (SELECT value FROM json_each(?))' : ''}`)
    .all(...(ids ? [JSON.stringify(ids)] : [])) as ({ id: number } & RawRating)[];
  return new Map(rows.map(({ id, rating, comment }) => [id, { rating, comment }]));
}

/** What a posted rating and comment should be stored as; a field not posted keeps the stored value. */
export function parseRatingInput(
  db: DatabaseSync, i: { rating?: string; comment?: string; scale?: string }, stored: RawRating
): { ok: RawRating } | { error: string } {
  if (i.rating === undefined && i.comment === undefined) return { ok: stored };
  const form = ratingForm(db);
  if (!form) return { error: 'Site ratings are off. Reload the page and try again.' };
  const next = { ...stored };
  if (i.comment !== undefined) {
    // Forms post CRLF, which would count each line break twice.
    next.comment = i.comment.replace(/\r\n?/g, '\n').trim() || null;
    if ((next.comment?.length ?? 0) > COMMENT_MAX) return { error: 'Comments can be at most 2,000 characters.' };
  }
  if (i.rating !== undefined) {
    const { scale, zeroIsScore } = form;
    if (i.scale !== scaleKey(scale)) return { error: 'Your rating scale changed. Reload the page and try again.' };
    const posted = i.rating.trim();
    const shown = ratingInputValue(stored.rating, form);
    // Untouched: the stored value may be finer than the box shows.
    if (posted === shown || (posted && shown && Number(posted) === Number(shown))) return { ok: next };
    const value = Number(posted);
    if (posted && !isOnScale(value, scale)) return { error: offScaleText(scale) };
    next.rating = !posted || (value === 0 && !zeroIsScore) ? null : toTen(value, scale.max);
  }
  return { ok: next };
}

/** parseRatingInput for the coffee form's fields; a new coffee has nothing stored. */
export function parseRatingForm(db: DatabaseSync, form: FormData, stored: RawRating = { rating: null, comment: null }) {
  const field = (name: string) => {
    const v = form.get(name);
    return typeof v === 'string' ? v : undefined;
  };
  return parseRatingInput(db, { rating: field('rating'), comment: field('rating_comment'), scale: field('rating_scale') }, stored);
}

// Writes `next` only over `was`. The coffee must then look edited, or an import's Undo would delete it (importBatches.ts),
// so updated_at is kept off created_at even within the same millisecond.
function writeRating(db: DatabaseSync, id: number, was: RawRating, next: RawRating): boolean {
  const now = Date.now();
  return db.prepare(
    `UPDATE coffees SET rating = ?, rating_comment = ?, updated_at = CASE created_at WHEN ? THEN ? ELSE ? END
     WHERE id = ? AND rating IS ? AND rating_comment IS ?`
  ).run(
    next.rating, next.comment, new Date(now).toISOString(), new Date(now + 1).toISOString(), new Date(now).toISOString(),
    id, was.rating, was.comment
  ).changes > 0;
}

/** No transaction of its own: callers already hold one. */
export function saveCoffeeRating(db: DatabaseSync, id: number, next: RawRating): { before: RawRating; after: RawRating } {
  const before = rawRatings(db, [id]).get(id)!;
  if (before.rating !== next.rating || before.comment !== next.comment) writeRating(db, id, before, next);
  return { before, after: next };
}

/** Undo: false, and nothing written, when the stored values are no longer `after`. */
export const restoreCoffeeRating = (db: DatabaseSync, id: number, before: RawRating, after: RawRating): boolean =>
  writeRating(db, id, after, before);

export const canSeeComments = (db: DatabaseSync, viewer: { canSeePrivate: boolean; visible?: ReadonlySet<string> }): boolean =>
  viewer.canSeePrivate || (getRatingSettings(db).commentsPublic && !!viewer.visible?.has('coffees'));
