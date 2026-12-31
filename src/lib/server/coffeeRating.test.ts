import { describe, it, expect } from 'vitest';
import { canSeeComments, coffeeRatings, effective, getRatingSettings, ratingScales, saveRatingSettings, type RatingSettings } from './coffeeRating';
import { createDb } from './db';

type Db = ReturnType<typeof createDb>;

const DEFAULTS: RatingSettings = {
  siteOn: false, scale: null, custom: null, zeroIsScore: false,
  showOnPages: null, commentsPublic: false, wins: 'site', shownOn: 'bq'
};

const set = (db: Db, s: Partial<RatingSettings>) => saveRatingSettings(db, { ...DEFAULTS, ...s });
const raw = (db: Db, value: string) =>
  db.prepare(`INSERT INTO app_meta (key, value) VALUES ('rating_settings', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(value);

const coffee = (db: Db, id: number, rating: number | null = null, comment: string | null = null) =>
  db.prepare(`INSERT INTO coffees (id, roaster, coffee_name, slug, created_at, updated_at, rating, rating_comment) VALUES (?, 'Roaster', 'Coffee', ?, '2026-01-01', '2026-01-01', ?, ?)`)
    .run(id, `c${id}`, rating, comment);

const bean = (db: Db, id: string, coffeeId: number, rating: number | null, notes: string | null = null, created = '2026-01-01') =>
  db.prepare(`INSERT INTO beanconqueror_beans (id, name, coffee_id, rating, notes, bc_created_at, imported_at) VALUES (?, 'Bean', ?, ?, ?, ?, '2026-01-01')`)
    .run(id, coffeeId, rating, notes, created);

// BQ data with a bean scale of 5 by 0.25 and a brew scale of 20 by 1.
function withBq(db: Db) {
  raw(db, '{}');
  db.prepare(`INSERT INTO app_meta (key, value) VALUES ('bq_rating_scales', ?)`).run(JSON.stringify({
    bean: { read: { max: 5, step: 0.25, from: 'export' } },
    brew: { read: { max: 20, step: 1, from: 'export' } }
  }));
  coffee(db, 100);
  bean(db, 'data', 100, null);
}

describe('rating settings', () => {
  it('defaults, then reads back what was saved', () => {
    const db = createDb(':memory:');
    expect(getRatingSettings(db)).toEqual(DEFAULTS);
    const s: RatingSettings = {
      siteOn: true, scale: 'custom', custom: { min: 0, max: 6, step: 0.5 }, zeroIsScore: true,
      showOnPages: false, commentsPublic: true, wins: 'bq', shownOn: 'own'
    };
    saveRatingSettings(db, s);
    expect(getRatingSettings(db)).toEqual(s);
  });

  it.each(['{nope', 'null', '5', '[]'])('gives the defaults for %s', (value) => {
    const db = createDb(':memory:');
    raw(db, value);
    expect(getRatingSettings(db)).toEqual(DEFAULTS);
  });

  it.each([
    ['siteOn', 'yes'], ['scale', '7'], ['custom', { min: 0, max: 5, step: 3 }], ['custom', { min: 0, max: '5', step: 1 }],
    ['custom', 4], ['zeroIsScore', 1], ['showOnPages', 'no'], ['commentsPublic', 'true'], ['wins', 'me'], ['shownOn', null]
  ] as const)('falls back for a bad %s of %j alone', (key, bad) => {
    const db = createDb(':memory:');
    const good: RatingSettings = {
      siteOn: true, scale: '5', custom: { min: 0, max: 6, step: 0.5 }, zeroIsScore: true,
      showOnPages: true, commentsPublic: true, wins: 'bq', shownOn: 'site'
    };
    raw(db, JSON.stringify({ ...good, [key]: bad }));
    expect(getRatingSettings(db)).toEqual({ ...good, [key]: DEFAULTS[key] });
  });

  it('changes the facts version when saved', () => {
    const db = createDb(':memory:');
    const version = () => (db.prepare(`SELECT n FROM facts_version`).get() as { n: number }).n;
    const before = version();
    set(db, { siteOn: true });
    expect(version()).toBeGreaterThan(before);
  });
});

describe('effective', () => {
  const off = { siteOn: false, wins: 'site' } as const;
  const on = { siteOn: true, wins: 'site' } as const;

  it.each([
    [off, 8, 6, { value: 6, source: 'bq', other: null }],
    [off, null, 6, { value: 6, source: 'bq', other: null }],
    [off, 8, null, null],
    [off, null, null, null],
    [on, 8, null, { value: 8, source: 'site', other: null }],
    [on, null, 6, { value: 6, source: 'bq', other: null }],
    [on, 8, 6, { value: 8, source: 'site', other: 6 }],
    [{ siteOn: true, wins: 'bq' } as const, 8, 6, { value: 6, source: 'bq', other: 8 }],
    [on, 0, 6, { value: 0, source: 'site', other: 6 }],
    [{ siteOn: true, wins: 'bq' } as const, 8, null, { value: 8, source: 'site', other: null }],
    [on, null, null, null]
  ])('%j with site %j and BQ %j', (s, site, bq, out) => {
    expect(effective<number>(site, bq, s)).toEqual(out);
  });
});

describe('ratingScales', () => {
  const ten = { min: 1, max: 10, step: 0.5 };

  it('is 1-10 without BQ data, for the default and for Match BQ', () => {
    const db = createDb(':memory:');
    expect(ratingScales(db)).toEqual({ site: ten, shown: { site: ten, bean: { max: 10, step: 0.5 }, brew: { max: 10, step: 0.5 } }, hasBq: false });
    set(db, { scale: 'bq' });
    expect(ratingScales(db).site).toEqual(ten);
  });

  it('matches the BQ bean scale by default, following an override', () => {
    const db = createDb(':memory:');
    withBq(db);
    expect(ratingScales(db)).toMatchObject({ site: { min: 0, max: 5, step: 0.25 }, hasBq: true });
    db.prepare(`UPDATE app_meta SET value = json_set(value, '$.bean.set', json('{"max":8,"step":1}')) WHERE key = 'bq_rating_scales'`).run();
    expect(ratingScales(db).site).toEqual({ min: 0, max: 8, step: 1 });
  });

  it('counts brews alone as BQ data', () => {
    const db = createDb(':memory:');
    db.prepare(`INSERT INTO beanconqueror_brews (id, bc_created_at, imported_at) VALUES (1, '2026-01-01', '2026-01-01')`).run();
    expect(ratingScales(db).hasBq).toBe(true);
  });

  it('takes a preset or the custom scale', () => {
    const db = createDb(':memory:');
    withBq(db);
    const site = (s: Partial<RatingSettings>) => (set(db, s), ratingScales(db).site);
    expect(site({ scale: '100' })).toEqual({ min: 1, max: 100, step: 1 });
    expect(site({ scale: 'custom', custom: { min: 2, max: 6, step: 2 } })).toEqual({ min: 2, max: 6, step: 2 });
    expect(site({ scale: 'custom' })).toEqual({ min: 0, max: 5, step: 0.25 });
  });

  const mine = { min: 1, max: 100, step: 1 };
  const five = { min: 0, max: 5, step: 0.25 };
  const bqBean = { max: 5, step: 0.25 };
  const bqBrew = { max: 20, step: 1 };
  const own = { max: 100, step: 1 };

  it.each([
    ['bq', true, { site: five, bean: bqBean, brew: bqBrew }],
    ['site', true, { site: mine, bean: own, brew: own }],
    ['own', true, { site: mine, bean: bqBean, brew: bqBrew }],
    ['site', false, { site: five, bean: bqBean, brew: bqBrew }],
    ['own', false, { site: five, bean: bqBean, brew: bqBrew }]
  ] as const)('shows %s with site ratings %j', (shownOn, siteOn, shown) => {
    const db = createDb(':memory:');
    withBq(db);
    set(db, { siteOn, shownOn, scale: '100' });
    expect(ratingScales(db).shown).toEqual(shown);
  });

  it('shows everything on the site scale without BQ data', () => {
    const db = createDb(':memory:');
    set(db, { siteOn: true, shownOn: 'own', scale: '100' });
    expect(ratingScales(db).shown).toEqual({ site: mine, bean: own, brew: own });
  });
});

describe('coffeeRatings', () => {
  const one = (db: Db) => coffeeRatings(db, [1]).get(1);
  const site = (value: number) => ({ value, source: 'site', other: null });

  it.each([
    [{}, null],
    [{ zeroIsScore: true }, site(0)],
    [{ zeroIsScore: true, scale: '10' as const }, null]
  ])('reads a stored 0 with %j', (s, out) => {
    const db = createDb(':memory:');
    withBq(db);
    set(db, { siteOn: true, ...s });
    coffee(db, 1, 0);
    expect(one(db)!.rating).toEqual(out);
  });

  it('never counts a BQ 0', () => {
    const db = createDb(':memory:');
    set(db, { siteOn: true, zeroIsScore: true, scale: 'custom', custom: { min: 0, max: 5, step: 1 } });
    coffee(db, 1);
    bean(db, 'a', 1, 0);
    expect(one(db)).toEqual({ rating: null, comment: null });
  });

  it('takes the highest rating of a bag and its non-blank notes', () => {
    const db = createDb(':memory:');
    coffee(db, 1);
    bean(db, 'a', 1, 6, '  ', '2026-01-01');
    bean(db, 'b', 1, 8, 'peach', '2026-01-02');
    expect(one(db)).toEqual({ rating: { value: 8, source: 'bq', other: null }, comment: { value: 'peach', source: 'bq', other: null } });
  });

  it('takes the highest rating wherever it is in the bag', () => {
    const db = createDb(':memory:');
    coffee(db, 1);
    bean(db, 'a', 1, 8, null, '2026-01-01');
    bean(db, 'b', 1, 6, null, '2026-01-02');
    expect(one(db)!.rating!.value).toBe(8);
  });

  it('keeps each different note once, by creation time, then id', () => {
    const db = createDb(':memory:');
    coffee(db, 1);
    bean(db, 'a', 1, null, 'late', '2026-01-02');
    bean(db, 'c', 1, null, 'second', '2026-01-01');
    bean(db, 'b', 1, null, 'first', '2026-01-01');
    bean(db, 'd', 1, null, ' first ', '2026-01-03');
    expect(one(db)!.comment!.value).toBe('first\nsecond\nlate');
  });

  it('decides rating and comment apart', () => {
    const db = createDb(':memory:');
    set(db, { siteOn: true });
    coffee(db, 1, 9, '  ');
    bean(db, 'a', 1, 6, 'peach');
    expect(one(db)).toEqual({ rating: { value: 9, source: 'site', other: 6 }, comment: { value: 'peach', source: 'bq', other: null } });
  });

  it('covers every coffee when no ids are given, and only the asked ones otherwise', () => {
    const db = createDb(':memory:');
    set(db, { siteOn: true });
    coffee(db, 1, 7, 'mine');
    coffee(db, 2);
    bean(db, 'a', 2, 5);
    coffee(db, 3);
    expect([...coffeeRatings(db)]).toEqual([
      [1, { rating: site(7), comment: { value: 'mine', source: 'site', other: null } }],
      [2, { rating: { value: 5, source: 'bq', other: null }, comment: null }],
      [3, { rating: null, comment: null }]
    ]);
    expect([...coffeeRatings(db, [2, 99]).keys()]).toEqual([2]);
    expect(coffeeRatings(db, []).size).toBe(0);
  });
});

describe('canSeeComments', () => {
  it.each([
    [false, true, undefined, true],
    [true, false, ['coffees'], true],
    [true, false, ['stats'], false],
    [true, false, undefined, false],
    [false, false, ['coffees'], false]
  ])('commentsPublic %j, private %j, visible %j', (commentsPublic, canSeePrivate, visible, out) => {
    const db = createDb(':memory:');
    set(db, { commentsPublic });
    expect(canSeeComments(db, { canSeePrivate, visible: visible && new Set(visible) })).toBe(out);
  });
});
