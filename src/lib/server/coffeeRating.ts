// The account's rating settings, and the one place that says what a coffee's rating and comment are.
import type { DatabaseSync } from 'node:sqlite';
import { customScaleError, SCALE_PRESETS, type BqScale, type Scale } from '../rating.ts';
import { getBqScales } from './bqScales.ts';

export type RatingSettings = {
  siteOn: boolean;
  scale: 'bq' | '10' | '5' | '100' | 'custom' | null; // null: not picked
  custom: Scale | null;
  zeroIsScore: boolean;
  showOnPages: boolean | null;
  commentsPublic: boolean;
  wins: 'site' | 'bq';
  shownOn: 'bq' | 'site' | 'own';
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
    shownOn: pick<RatingSettings['shownOn']>(v.shownOn, ['bq', 'site', 'own'], 'bq')
  };
}

export function saveRatingSettings(db: DatabaseSync, s: RatingSettings): void {
  db.prepare(`INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .run(KEY, JSON.stringify(s));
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

export const canSeeComments = (db: DatabaseSync, viewer: { canSeePrivate: boolean; visible?: ReadonlySet<string> }): boolean =>
  viewer.canSeePrivate || (getRatingSettings(db).commentsPublic && !!viewer.visible?.has('coffees'));
