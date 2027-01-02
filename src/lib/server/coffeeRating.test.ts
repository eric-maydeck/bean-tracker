import { describe, it, expect, vi } from 'vitest';
import {
  applyRatingSettings, canSeeComments, coffeeRatings, effective, getRatingSettings, parseRatingInput, ratingForm, ratingScales,
  rawRatings, restoreCoffeeRating, saveCoffeeRating, saveRatingSettings, type RawRating, type RatingSettings
} from './coffeeRating';
import { bqScaleOverrides, getBqScales } from './bqScales';
import { createDb } from './db';

type Db = ReturnType<typeof createDb>;

const DEFAULTS: RatingSettings = {
  siteOn: false, scale: null, custom: null, zeroIsScore: false,
  showOnPages: null, commentsPublic: false, wins: 'site', shownOn: 'bq',
  sendRating: 'off', sendComment: 'off', sendZero: 'skip'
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
      showOnPages: false, commentsPublic: true, wins: 'bq', shownOn: 'own',
      sendRating: 'blank', sendComment: 'append', sendZero: 'both'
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
    ['custom', 4], ['zeroIsScore', 1], ['showOnPages', 'no'], ['commentsPublic', 'true'], ['wins', 'me'], ['shownOn', null],
    ['sendRating', 'yes'], ['sendComment', true], ['sendZero', 0]
  ] as const)('falls back for a bad %s of %j alone', (key, bad) => {
    const db = createDb(':memory:');
    const good: RatingSettings = {
      siteOn: true, scale: '5', custom: { min: 0, max: 6, step: 0.5 }, zeroIsScore: true,
      showOnPages: true, commentsPublic: true, wins: 'bq', shownOn: 'site',
      sendRating: 'always', sendComment: 'replace', sendZero: 'note'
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

describe('parseRatingInput', () => {
  const none: RawRating = { rating: null, comment: null };
  const stored: RawRating = { rating: 8.3, comment: 'peach' };
  const on = (s: Partial<RatingSettings> = {}) => {
    const db = createDb(':memory:');
    set(db, { siteOn: true, ...s });
    return db;
  };

  it.each([
    ['10', '1-10-0.5', '8.5', 8.5],
    ['100', '1-100-1', '85', 8.5],
    ['10', '1-10-0.5', '  ', null]
  ] as const)('on the %s scale (%s) reads %j as %j', (name, scale, rating, out) => {
    expect(parseRatingInput(on({ scale: name }), { rating, scale }, none)).toEqual({ ok: { rating: out, comment: null } });
  });

  it.each(['8.3', 'abc', '11', '0', 'Infinity'])('refuses %j on 1-10 by 0.5', (rating) => {
    expect(parseRatingInput(on(), { rating, scale: '1-10-0.5' }, none)).toEqual({ error: 'Use 1 to 10 in steps of 0.5.' });
  });

  it('keeps an untouched rating that is off the steps', () => {
    const db = on();
    const post = (rating: string) => parseRatingInput(db, { rating, scale: '1-10-0.5' }, stored);
    expect(post('8.5')).toEqual({ ok: stored });
    expect(post('8.50')).toEqual({ ok: stored });
    expect(post('8')).toEqual({ ok: { rating: 8, comment: 'peach' } });
    expect(post('')).toEqual({ ok: { rating: null, comment: 'peach' } });
  });

  it('reads 0 as unrated, or as a score when asked to', () => {
    const post = (zeroIsScore: boolean) => parseRatingInput(
      on({ scale: 'custom', custom: { min: 0, max: 5, step: 1 }, zeroIsScore }), { rating: '0', scale: '0-5-1' }, stored);
    expect(post(false)).toEqual({ ok: { rating: null, comment: 'peach' } });
    expect(post(true)).toEqual({ ok: { rating: 0, comment: 'peach' } });
  });

  it('keeps what was not posted', () => {
    const db = on();
    expect(parseRatingInput(db, {}, stored)).toEqual({ ok: stored });
    expect(parseRatingInput(db, { comment: 'plum' }, stored)).toEqual({ ok: { rating: 8.3, comment: 'plum' } });
    expect(parseRatingInput(db, { rating: '7', scale: '1-10-0.5' }, stored)).toEqual({ ok: { rating: 7, comment: 'peach' } });
  });

  it.each(['1-5-0.25', undefined])('refuses a rating posted for scale %j', (scale) => {
    expect(parseRatingInput(on(), { rating: '5', scale }, none))
      .toEqual({ error: 'Your rating scale changed. Reload the page and try again.' });
  });

  it('refuses a rating or a comment with site ratings off, and passes a form without them', () => {
    const db = createDb(':memory:');
    expect(parseRatingInput(db, { rating: '8', scale: '1-10-0.5' }, stored)).toEqual({ error: expect.any(String) });
    expect(parseRatingInput(db, { comment: '' }, stored)).toEqual({ error: expect.any(String) });
    expect(parseRatingInput(db, {}, stored)).toEqual({ ok: stored });
  });

  it('trims a comment, keeps its line breaks, and takes blank as none', () => {
    const db = on();
    const post = (comment: string) => parseRatingInput(db, { comment }, stored);
    expect(post('  one\r\ntwo \n')).toEqual({ ok: { rating: 8.3, comment: 'one\ntwo' } });
    expect(post(' \n ')).toEqual({ ok: { rating: 8.3, comment: null } });
    expect(post('x'.repeat(2000))).toMatchObject({ ok: {} });
    expect(post('x'.repeat(2001))).toEqual({ error: 'Comments can be at most 2,000 characters.' });
  });
});

describe('saving a rating', () => {
  const at = (db: Db) => db.prepare(`SELECT created_at, updated_at FROM coffees WHERE id = 1`).get() as { created_at: string; updated_at: string };
  const version = (db: Db) => (db.prepare(`SELECT n FROM facts_version`).get() as { n: number }).n;
  const next = { rating: 7.77, comment: 'plum' };

  it('returns before and after, stamps the coffee and refreshes the facts', () => {
    const db = createDb(':memory:');
    coffee(db, 1, 8.3);
    const v = version(db);
    expect(saveCoffeeRating(db, 1, next)).toEqual({ before: { rating: 8.3, comment: null }, after: next });
    expect([...rawRatings(db, [1])]).toEqual([[1, next]]);
    expect(at(db).updated_at > '2026-01-01').toBe(true);
    expect(version(db)).toBeGreaterThan(v);
  });

  it('writes nothing when nothing changed', () => {
    const db = createDb(':memory:');
    coffee(db, 1, 8.3, 'peach');
    saveCoffeeRating(db, 1, { rating: 8.3, comment: 'peach' });
    expect(at(db).updated_at).toBe('2026-01-01');
  });

  it('looks edited even when saved in the instant the coffee was created', () => {
    vi.useFakeTimers({ now: new Date('2026-03-01T10:00:00.000Z') });
    try {
      const db = createDb(':memory:');
      coffee(db, 1);
      db.exec(`UPDATE coffees SET created_at = '2026-03-01T10:00:00.000Z', updated_at = '2026-03-01T10:00:00.000Z'`);
      saveCoffeeRating(db, 1, next);
      expect(at(db).updated_at).not.toBe(at(db).created_at);
      db.exec(`UPDATE coffees SET updated_at = created_at`);
      restoreCoffeeRating(db, 1, { rating: null, comment: null }, next);
      expect(at(db).updated_at).not.toBe(at(db).created_at);
    } finally {
      vi.useRealTimers();
    }
  });

  it('restores the exact stored values, unless they changed since', () => {
    const db = createDb(':memory:');
    coffee(db, 1, 25 / 3);
    const first = saveCoffeeRating(db, 1, next);
    expect(restoreCoffeeRating(db, 1, first.before, first.after)).toBe(true);
    expect(rawRatings(db).get(1)).toEqual({ rating: 25 / 3, comment: null });

    const second = saveCoffeeRating(db, 1, next);
    saveCoffeeRating(db, 1, { rating: 7.77, comment: 'other' });
    expect(restoreCoffeeRating(db, 1, second.before, second.after)).toBe(false);
    expect(rawRatings(db).get(1)).toEqual({ rating: 7.77, comment: 'other' });
  });
});

describe('ratingForm', () => {
  it('is the entry scale with site ratings on, else nothing', () => {
    const db = createDb(':memory:');
    expect(ratingForm(db)).toBeNull();
    set(db, { siteOn: true, scale: '100', zeroIsScore: true });
    expect(ratingForm(db)).toEqual({ scale: { min: 1, max: 100, step: 1 }, zeroIsScore: true });
  });
});

describe('applyRatingSettings', () => {
  const next: RatingSettings = { ...DEFAULTS, siteOn: true, scale: '5' };
  const imported = () => {
    const db = createDb(':memory:');
    withBq(db);
    db.exec(`UPDATE beanconqueror_beans SET rating = 8`);
    db.exec(`INSERT INTO beanconqueror_brews (id, rating, bc_created_at, imported_at) VALUES (1, 8, '2026-01-01', '2026-01-01')`);
    return db;
  };
  const beanRating = (db: Db) => (db.prepare(`SELECT rating FROM beanconqueror_beans`).get() as { rating: number }).rating;

  it('saves the settings and the overrides together', () => {
    const db = imported();
    expect(applyRatingSettings(db, next, { bean: { max: 10, step: 0.5 } })).toBeNull();
    expect(getRatingSettings(db)).toEqual(next);
    expect(bqScaleOverrides(db)).toEqual({ bean: { max: 10, step: 0.5 } });
    expect(beanRating(db)).toBe(4);
  });

  it('changes nothing when the brew scale is refused', () => {
    const db = imported();
    const before = getRatingSettings(db);
    expect(applyRatingSettings(db, next, { bean: { max: 10, step: 0.5 }, brew: { max: 5, step: 1 } })).toEqual(expect.any(String));
    expect(getRatingSettings(db)).toEqual(before);
    expect(bqScaleOverrides(db)).toEqual({});
    expect(beanRating(db)).toBe(8);
    expect(getBqScales(db).bean.inUse).toEqual({ max: 5, step: 0.25 });
  });

  it('refuses a bad custom scale with its message', () => {
    const db = createDb(':memory:');
    expect(applyRatingSettings(db, { ...next, scale: 'custom', custom: { min: 0, max: 5, step: 3 } }, {}))
      .toBe('The step must divide the range exactly.');
    expect(applyRatingSettings(db, { ...next, scale: 'custom' }, {})).toBe('Minimum, maximum and step must all be numbers.');
    expect(getRatingSettings(db)).toEqual(DEFAULTS);
  });

  it('refuses an override before any import', () => {
    const db = createDb(':memory:');
    expect(applyRatingSettings(db, next, { brew: { max: 20, step: 1 } })).toEqual(expect.any(String));
    expect(getRatingSettings(db)).toEqual(DEFAULTS);
  });
});
