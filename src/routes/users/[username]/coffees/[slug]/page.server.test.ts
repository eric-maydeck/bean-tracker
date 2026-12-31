import { afterEach, describe, it, expect, vi } from 'vitest';
import { setBrewingZone } from '#lib/localDate.ts';
import { isRedirect, isActionFailure } from '@sveltejs/kit';

// getDb() is a lazily-created singleton keyed off DATA_DIR — set before the
// first import touches it so this file gets its own in-memory database
// (vitest isolates modules per test file, so this doesn't leak elsewhere).

import { getDb, setDefaultCaffeine } from '#lib/server/db.ts';
import { setCostHiding } from '#lib/server/costHiding.ts';
import { getRatingSettings, saveRatingSettings, type RatingSettings } from '#lib/server/coffeeRating.ts';
import { saveGrinderBurrs } from '#lib/server/burrs.ts';
import { createCoffee, updateCoffee, getRedirectSlug, type NewCoffeeInput } from '#lib/server/coffees.ts';
import { load, actions } from './+page.server';
import { load as insightsLoad } from '../../stats/+page.server';

function sampleInput(overrides: Partial<NewCoffeeInput> = {}): NewCoffeeInput {
  return {
    roaster: 'Test Roasters',
    coffee_name: 'Sample Blend',
    origin: 'Ethiopia',
    roast_level: 'Light',
    processing: 'Washed',
    amount_g: 200,
    cost: 18,
    roast_date: '2026-01-01',
    frozen_start_date: null,
    frozen_end_date: null,
    rest_days_low: 10,
    rest_days_high: 20,
    image_url: null,
    ...overrides
  };
}

describe('getRedirectSlug (pure helper)', () => {
  it('finds the current slug for a renamed coffee\'s old slug', () => {
    const db = getDb();
    const { id, slug: oldSlug } = createCoffee(db, sampleInput({ coffee_name: 'Redirect Helper Test' }));
    updateCoffee(db, id, sampleInput({ coffee_name: 'Redirect Helper Test' }), 'redirect-helper-new-slug');
    expect(getRedirectSlug(db, oldSlug)).toBe('redirect-helper-new-slug');
  });
});

describe('load (coffee detail page)', () => {
  it('redirects 301, no-store, to the current slug for an old one', async () => {
    const db = getDb();
    const { id, slug: oldSlug } = createCoffee(db, sampleInput({ coffee_name: 'Redirect Load Test' }));
    updateCoffee(db, id, sampleInput({ coffee_name: 'Redirect Load Test' }), 'redirect-load-new-slug');

    const headers: Record<string, string> = {};
    const fakeEvent = {
      params: { slug: oldSlug, username: 'tester' }, url: new URL('http://x/'),
      setHeaders: (h: Record<string, string>) => Object.assign(headers, h),
      locals: { canEdit: false }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any;

    getDb();
    setBrewingZone('America/Denver'); // getDb makes the db (UTC when empty) on first use
    try {
      await load(fakeEvent);
      expect.unreachable('load should have thrown a redirect');
    } catch (err) {
      if (!isRedirect(err)) throw err;
      expect(err.status).toBe(301);
      expect(err.location).toBe('/users/tester/coffees/redirect-load-new-slug');
      expect(headers['cache-control']).toBe('no-store');
    }
  });
});

describe('coffee page Bean Conqueror link', () => {
  it('load includes the linked bean; Unlink is admin-only and returns the bean to the list', async () => {
    const db = getDb();
    const { id, slug } = createCoffee(db, sampleInput({ coffee_name: 'Linked Page Test' }));
    db.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES ('pb1', 'BQ Name', '2026-10-01', ?)`).run(id);
    const event = (canEdit: boolean) => ({ params: { slug }, url: new URL('http://x/'), setHeaders: () => {}, locals: { canEdit } }) as never;

    const data = (await load(event(false))) as { beanConqueror: unknown };
    expect(data.beanConqueror).toEqual({ id: 'pb1', name: 'BQ Name', portions: 1, brewCount: 0 });

    await expect(actions.unlinkBeanConqueror(event(false))).rejects.toMatchObject({ status: 401 });
    expect(await actions.unlinkBeanConqueror(event(true))).toEqual({ success: true });
    const again = await actions.unlinkBeanConqueror(event(true));
    expect(isActionFailure(again) && again.status).toBe(400);
  });
});

describe("coffee page counts days on the local date", () => {
  it('at 21:00 local (UTC already the next day) days since roast is local-today minus roast', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-14T03:00:00Z')); // 2026-10-13 21:00 MDT
    try {
      const { slug } = createCoffee(getDb(), sampleInput({ coffee_name: 'local Day Test', roast_date: '2026-10-01' }));
      const data = (await load({ params: { slug }, url: new URL('http://x/'), setHeaders: () => {}, locals: { canEdit: false } } as never)) as {
        coffee: { days_since_roast: number };
      };
      expect(data.coffee.days_since_roast).toBe(12);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('coffee page vs like coffees', () => {
  it('ranks a bag among like coffees; none without rated brews', () => {
    const db = getDb();
    const ev = (slug: string) => ({ params: { slug }, url: new URL('http://x/'), setHeaders: () => {}, locals: { canEdit: false } }) as never;
    const ratings = [9, 8, 8, 7];
    const made = ratings.map((r, k) => {
      const c = createCoffee(db, sampleInput({ coffee_name: `Like ${k}`, roaster: `Roaster ${k}`, origin: ['Kenya', 'Peru', 'Brazil', 'Ethiopia'][k], roast_level: 'Light', processing: 'Washed' }));
      db.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES (?, 'C', '2026-10-01', ?)`).run(`lk${k}`, c.id);
      // 6 brews: Once dialed drops the first 2, leaving the 3 other bags 4 each (the pooled 10+).
      for (let j = 0; j < 6; j++)
        db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, ground_coffee_g, rating, imported_at) VALUES (?, ?, 15, ?, '2026-10-01')`)
          .run(`2026-09-0${j + 1}T08:00:00`, `lk${k}`, r);
      return c;
    });
    // A decaf Washed Light bag (rated 1) must not move the panel: decaf ratings are left out, as in Leaderboards' default.
    const dec = createCoffee(db, sampleInput({ coffee_name: 'Like Decaf', roaster: 'Roaster 9', origin: 'Colombia', roast_level: 'Light', processing: 'Washed', decaf: true }));
    db.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES ('lkd', 'C', '2026-10-01', ?)`).run(dec.id);
    for (let j = 0; j < 6; j++)
      db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, ground_coffee_g, rating, imported_at) VALUES (?, 'lkd', 15, 1, '2026-10-01')`).run(`2026-09-0${j + 1}T08:00:00`);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const like = (load(ev(made[1].slug)) as any).like;
    expect(like).toMatchObject({ label: 'Washed Light coffees', rank: 2, of: 4 });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((load(ev(dec.slug)) as any).like).toBeNull();
    // The panel's gap equals the Leaderboards vs-like row.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rows = ((insightsLoad({ params: { username: 'x' }, url: new URL('http://localhost/stats?tab=leaderboards&rank=like&range=all') } as never) as any).boards.coffees) as { key: string; value: number }[];
    expect(rows.find((r) => r.key === String(made[1].id))!.value).toBeCloseTo(like.gap, 10);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((load(ev(made[0].slug)) as any).like).toMatchObject({ label: 'Washed Light coffees', rank: 1, of: 4, place: '1st of 4' });
    const bare = createCoffee(db, sampleInput({ coffee_name: 'Like None' }));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((load(ev(bare.slug)) as any).like).toBeNull();
    // No rated brews at all: no line either.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((load(ev(bare.slug)) as any).noLike).toBeNull();

    // Gate P4: why there's no panel, its counts, and the nearest view that has one (?ratings=all).
    const at = (slug: string, q = '') => load({ params: { slug }, url: new URL(`http://x/?${q}`), setHeaders: () => {}, locals: { canEdit: false } } as never) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    // A decaf coffee compares only with decafs, a caffeinated one only with caffeinated, whatever caffeine= or the default says.
    expect(at(dec.slug).noLike).toMatchObject({ why: 'No comparison yet: too few similar decaf coffees to compare with.' });
    expect(at(dec.slug, 'caffeine=all').like).toBeNull();
    setDefaultCaffeine(db, 'all');
    expect(at(dec.slug).like).toBeNull();
    expect(at(made[1].slug)).toMatchObject({ like: { label: 'Washed Light coffees', of: 4 } }); // the decaf bag is not in its group
    expect(at(made[1].slug, 'caffeine=decaf').like).toMatchObject({ of: 4 });
    expect(at(dec.slug, 'caffeine=all').likeView).toEqual({});
    setDefaultCaffeine(db, 'decaf');
    expect(at(made[1].slug).like).toMatchObject({ of: 4 });
    setDefaultCaffeine(db, 'caffeinated');
    // Enough decafs: the decaf coffee ranks among them alone.
    const decs = [2, 5, 8].map((r, k) => {
      const c = createCoffee(db, sampleInput({ coffee_name: `Dc ${k}`, roaster: `Dr ${k}`, origin: 'Peru', roast_level: 'Light', processing: 'Washed', decaf: true }));
      db.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES (?, 'C', '2026-10-01', ?)`).run(`dc${k}`, c.id);
      for (let j = 0; j < 6; j++)
        db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, ground_coffee_g, rating, imported_at) VALUES (?, ?, 15, ?, '2026-10-01')`).run(`2026-09-0${j + 1}T08:00:00`, `dc${k}`, r);
      return c;
    });
    expect(at(dec.slug).like).toMatchObject({ rank: 4, of: 4 }); // rated 1 against the decafs 2, 5, 8, never the 9s
    expect(at(made[1].slug).like).toMatchObject({ of: 4 });
    db.prepare(`DELETE FROM beanconqueror_brews WHERE bean_id LIKE 'dc%'`).run();
    for (const c of decs) db.prepare('DELETE FROM coffees WHERE id = ?').run(c.id);
    const old = createCoffee(db, sampleInput({ coffee_name: 'Like Old', roaster: 'Roaster 8', origin: 'Kenya', roast_level: 'Light', processing: 'Washed' }));
    db.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES ('lko', 'C', '2026-10-01', ?)`).run(old.id);
    for (let j = 0; j < 3; j++)
      db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, ground_coffee_g, rating, imported_at) VALUES (?, 'lko', 15, 8, '2026-10-01')`).run(`2026-05-0${j + 1}T08:00:00`);
    expect(at(old.slug).noLike).toEqual({
      why: 'No comparison yet: all 3 rated brews are from before calibration.',
      rows: [['Rated brews', '3'], ['Before calibration', '3'], ['Dial-in brews', '0']],
      fix: { ratings: 'all' }
    });
    expect(at(old.slug, 'ratings=all').like).toMatchObject({ label: 'Washed Light coffees' });
    // A 4th early brew makes the first 2 dial-in brews too; they count once, under Before calibration (rows add up).
    db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, ground_coffee_g, rating, imported_at) VALUES ('2026-05-04T08:00:00', 'lko', 15, 8, '2026-10-01')`).run();
    expect(at(old.slug).noLike.rows).toEqual([['Rated brews', '4'], ['Before calibration', '4'], ['Dial-in brews', '0']]);
  });
});

describe('coffee page with backlog costs hidden', () => {
  const at = (slug: string, canEdit = false) =>
    load({ params: { slug }, url: new URL('http://x/'), setHeaders: () => {}, locals: { canEdit } } as never) as unknown as {
      coffee: { cost: number | null; cost_per_gram: number | null };
      hideCosts: boolean;
    };

  it('a visitor gets no cost or cost/g; off it is back; the account keeps cost for its edit form only', () => {
    const { slug } = createCoffee(getDb(), sampleInput({ coffee_name: 'Hidden Cost Test', cost: 20, amount_g: 200 }));
    setCostHiding(getDb(), { all: true, backlog: true, stats: false });
    expect(at(slug)).toMatchObject({ hideCosts: true, coffee: { cost: null, cost_per_gram: null } });
    expect(at(slug, true)).toMatchObject({ hideCosts: true, coffee: { cost: 20, cost_per_gram: null } });
    setCostHiding(getDb(), { all: false, backlog: true, stats: false });
    expect(at(slug)).toMatchObject({ hideCosts: false, coffee: { cost: 20, cost_per_gram: 0.1 } });
  });
});

describe('coffee page facts builds with backlog costs hidden', () => {
  it('a visitor load builds the facts once, for like coffees, favorite grind and best brew (#189)', () => {
    const db = getDb();
    const { id, slug } = createCoffee(db, sampleInput({ coffee_name: 'One Build Test' }));
    setCostHiding(db, { all: true, backlog: true, stats: false });
    // These writes bump facts_version, so the load starts with nothing cached.
    db.prepare(`INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('one-mill', 'One Mill', 'x')`).run();
    db.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES ('one-bean', 'C', 'x', ?)`).run(id);
    db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, mill_id, rating, imported_at) VALUES ('2026-09-01T08:00:00.000Z', 'one-bean', 'one-mill', 8, 'x')`).run();
    const prepare = vi.spyOn(db, 'prepare');
    const d = load({ params: { slug }, url: new URL('http://x/'), setHeaders: () => {}, locals: { canEdit: false, target: { id: 1, visible: new Set(['coffees', 'gear']) } } } as never) as unknown as { favoriteGrind: unknown[]; bestBrew: unknown };
    const builds = prepare.mock.calls.filter(([sql]) => sql.includes('AS bean_name')); // the facts query
    prepare.mockRestore();
    setCostHiding(db, { all: false, backlog: false, stats: false });
    expect([d.favoriteGrind.length, !!d.bestBrew, builds.length]).toEqual([1, true, 1]);
  });
});

describe('share link with backlog costs hidden', () => {
  it('a visitor link omits the cost; the account keeps it', () => {
    const { slug } = createCoffee(getDb(), sampleInput({ coffee_name: 'Share Cost Test', cost: 20, amount_g: 200 }));
    const at = (canEdit: boolean) =>
      (load({ params: { slug }, url: new URL('http://x/'), setHeaders: () => {}, locals: { canEdit } } as never) as unknown as { bqShareUrl: string }).bqShareUrl;
    setCostHiding(getDb(), { all: false, backlog: false, stats: false });
    const full = at(false);
    setCostHiding(getDb(), { all: true, backlog: true, stats: false });
    expect(at(false)).not.toBe(full);
    expect(at(true)).toBe(full);
  });
});

describe('coffee page best brew (Favorites tile)', () => {
  it('is the highest-rated brew with its Recent-panel tip; null without a rated brew', () => {
    const db = getDb();
    const ev = (slug: string) => ({ params: { slug }, url: new URL('http://x/'), setHeaders: () => {}, locals: { canEdit: false, target: { id: 1, visible: new Set(['coffees', 'gear']) } } }) as never;
    const c = createCoffee(db, sampleInput({ coffee_name: 'Best Brew', roaster: 'Roaster B' }));
    const bare = createCoffee(db, sampleInput({ coffee_name: 'No Brews', roaster: 'Roaster N' }));
    db.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES ('bb1', 'C', '2026-10-01', ?)`).run(c.id);
    for (const [at, r, g] of [['2026-09-01T08:00:00', 7, '12'], ['2026-09-02T08:00:00', 9, '14'], ['2026-09-03T08:00:00', 8, '13']] as const)
      db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, ground_coffee_g, rating, grind_setting, imported_at) VALUES (?, 'bb1', 15, ?, ?, '2026-10-01')`).run(at, r, g);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const best = (load(ev(c.slug)) as any).bestBrew;
    expect(best).toMatchObject({ rating: 9, date: '2026-09-02', setting: '14' });
    expect(best.tip.groups.flatMap((g: { rows: string[][] }) => g.rows)).toContainEqual(['Rank', 'Best of 3']);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((load(ev(bare.slug)) as any).bestBrew).toBeNull();
  });
});

describe('coffee page best brew free text', () => {
  it('shows brew notes and the recipe name only to a viewer who can open stats / recipes', () => {
    const db = getDb();
    const c = createCoffee(db, sampleInput({ coffee_name: 'Private Notes', roaster: 'Roaster P' }));
    db.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES ('pn1', 'C', '2026-10-01', ?)`).run(c.id);
    const brew = db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, ground_coffee_g, rating, notes, imported_at) VALUES ('2026-09-01T08:00:00', 'pn1', 15, 9, 'secret note', '2026-10-01')`).run();
    const rec = db.prepare(`INSERT INTO recipes (name, definition, created_at, updated_at) VALUES ('Secret Recipe', '{}', '2026-01-01', '2026-01-01')`).run();
    db.prepare(`INSERT INTO brew_recipe_matches (brew_id, recipe_id, how) VALUES (?, ?, 'logged')`).run(brew.lastInsertRowid, rec.lastInsertRowid);
    const tip = (locals: object) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const t = (load({ params: { slug: c.slug }, url: new URL('http://x/'), setHeaders: () => {}, locals: { canEdit: false, ...locals } } as never) as any).bestBrew.tip;
      return { note: t.note, rows: t.groups.flatMap((g: { rows: string[][] }) => g.rows.map((r) => r[0])) };
    };
    const visitor = tip({ canSeePrivate: false, target: { id: 1, visible: new Set(['coffees']) } });
    expect(visitor.note).toBeUndefined();
    expect(visitor.rows).not.toContain('Recipe');
    expect(tip({ canSeePrivate: false, target: { id: 1, visible: new Set(['coffees', 'stats']) } })).toMatchObject({ note: 'secret note' });
    expect(tip({ canSeePrivate: false, target: { id: 1, visible: new Set(['coffees', 'recipes']) } }).rows).toContain('Recipe');
    const owner = tip({ canSeePrivate: true, canEdit: true });
    expect(owner.note).toBe('secret note');
    expect(owner.rows).toContain('Recipe');
  });
});

describe('coffee page when Gear is private', () => {
  it('sends a visitor no gear name or grind setting; everything with Gear public and for the owner', () => {
    const db = getDb();
    db.exec(`INSERT INTO beanconqueror_methods (id, name, imported_at) VALUES ('own', 'Own Cone', 'x'), ('sec', 'Secret Cone', 'x');
      INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('gw', 'Own Mill', 'x')`);
    const [mine, other] = ['Gear Words', 'Gear Words Elsewhere'].map((n) => createCoffee(db, sampleInput({ coffee_name: n, roaster: 'Roaster G' })));
    for (const [c, m] of [[mine, 'own'], [other, 'sec']] as const) {
      db.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES (?, 'C', 'x', ?)`).run(`gw${c.id}`, c.id);
      db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, mill_id, grind_setting, rating, imported_at) VALUES ('2026-09-01T08:00:00', ?, ?, 'gw', '1.4.3', 9, 'x')`).run(`gw${c.id}`, m);
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const at = (canSeePrivate: boolean, visible: string[]) => load({ params: { slug: mine.slug }, url: new URL('http://x/'), setHeaders: () => {}, locals: { canEdit: canSeePrivate, canSeePrivate, target: { id: 1, visible: new Set(visible) } } } as never) as any;
    const hidden = at(false, ['coffees']);
    expect(JSON.stringify(hidden)).not.toMatch(/Secret Cone|Own Cone|Own Mill|1\.4\.3/);
    expect(hidden).toMatchObject({ gearHidden: true, favoriteGrind: [], bestBrew: { rating: 9, on: null, setting: null, dripper: null } });
    expect(hidden.bestBrew.tip.groups.map((g: { title: string }) => g.title)).not.toContain('Gear');
    for (const d of [at(false, ['coffees', 'gear']), at(true, ['coffees', 'gear'])]) {
      expect(d.brewer.byName).toHaveProperty('Secret Cone');
      expect(d).toMatchObject({ gearHidden: false, favoriteGrind: [{ grinder: 'Own Mill', best: { setting: '1.4.3', dripper: 'Own Cone' } }], bestBrew: { on: 'Own Mill', setting: '1.4.3' } });
    }
  });

  it('sends a visitor no burr set name either, on a grinder split over two sets (#189)', () => {
    const db = getDb();
    db.exec(`INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('bs', 'Split Mill', 'x')`);
    saveGrinderBurrs(db, 'Split Mill', { sets: ['Hidden Flat 64', 'Hidden Conical 48'], history: [{ burrs: 'Hidden Flat 64', from: null }, { burrs: 'Hidden Conical 48', from: '2026-09-02' }] });
    const c = createCoffee(db, sampleInput({ coffee_name: 'Burr Words', roaster: 'Roaster G' }));
    db.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES ('bsb', 'C', 'x', ?)`).run(c.id);
    for (const [day, rating] of [[1, 8], [2, 9]])
      db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, mill_id, rating, imported_at) VALUES (?, 'bsb', 'bs', ?, 'x')`).run(`2026-09-0${day}T08:00:00`, rating);
    const at = (canSeePrivate: boolean) => JSON.stringify(load({ params: { slug: c.slug }, url: new URL('http://x/'), setHeaders: () => {}, locals: { canEdit: canSeePrivate, canSeePrivate, target: { id: 1, visible: new Set(canSeePrivate ? ['coffees', 'gear'] : ['coffees']) } } } as never));
    const names = ['Split Mill', 'Hidden Flat 64', 'Hidden Conical 48'];
    const owner = at(true), visitor = at(false);
    for (const n of names) {
      expect(owner).toContain(n);
      expect(visitor).not.toContain(n);
    }
  });
});

describe('coffee page rating tile (#335)', () => {
  const settings = (o: Partial<RatingSettings>) =>
    saveRatingSettings(getDb(), { ...getRatingSettings(getDb()), siteOn: false, scale: '10', showOnPages: null, commentsPublic: false, wins: 'site', ...o });
  afterEach(() => settings({ scale: null }));

  let n = 0;
  function rated(site: number | null, bq: number | null, comment: string | null = null, bqNote: string | null = null) {
    const db = getDb();
    const c = createCoffee(db, sampleInput({ coffee_name: `Rated ${++n}` }));
    db.prepare(`UPDATE coffees SET rating = ?, rating_comment = ? WHERE id = ?`).run(site, comment, c.id);
    if (bq !== null || bqNote !== null)
      db.prepare(`INSERT INTO beanconqueror_beans (id, name, rating, notes, imported_at, coffee_id) VALUES (?, 'B', ?, ?, 'x', ?)`).run(`rt${n}`, bq, bqNote, c.id);
    return c;
  }
  const owner = { canEdit: true, canSeePrivate: true };
  const visitor = { canEdit: false, canSeePrivate: false, target: { id: 1, visible: new Set(['coffees']) } };
  const tile = (slug: string, locals: object = visitor) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (load({ params: { slug }, url: new URL('http://x/'), setHeaders: () => {}, locals } as never) as any).rating;
  const post = (slug: string, fields: Record<string, string>, locals: object = owner) => {
    const body = new FormData();
    for (const [k, v] of Object.entries(fields)) body.append(k, v);
    return { params: { slug }, locals, request: new Request('http://x/', { method: 'POST', body }) } as never;
  };
  const stored = (id: number) => ({ ...getDb().prepare(`SELECT rating, rating_comment AS comment FROM coffees WHERE id = ?`).get(id) });

  it.each([
    ['off, site and BQ: BQ', false, 'site', 9, 7, 'bq 7', null],
    ['off, site only: none', false, 'site', 9, null, null, null],
    ['on, site only: site', true, 'site', 9, null, 'site 9', null],
    ['on, BQ only: BQ', true, 'site', null, 7, 'bq 7', null],
    ['on, both, site wins', true, 'site', 9, 7, 'site 9', 'bq 7'],
    ['on, both, BQ wins', true, 'bq', 9, 7, 'bq 7', 'site 9']
  ] as const)('%s', (_, siteOn, wins, site, bq, main, other) => {
    settings({ siteOn, wins, showOnPages: true });
    const t = tile(rated(site, bq).slug);
    const text = (p: { source: string; text: string; max: number } | null | undefined) => (p ? `${p.source} ${p.text}` : null);
    expect([text(t?.main), text(t?.other)]).toEqual([main, other]);
    if (t) expect(t.main.max).toBe(10);
  });

  it('a visitor gets nothing with ratings not shown on pages, and unset follows site ratings', () => {
    const { slug } = rated(9, 7);
    expect(tile(slug)).toBeNull(); // unset, site off
    settings({ siteOn: true });
    expect(tile(slug)).toMatchObject({ main: { text: '9' }, form: null, hiddenFromVisitors: false });
    settings({ siteOn: true, showOnPages: false });
    expect(tile(slug)).toBeNull();
    expect(tile(slug, owner)).toMatchObject({ main: { text: '9' }, hiddenFromVisitors: true });
    settings({ showOnPages: false });
    expect(tile(slug, owner)).toBeNull(); // nothing to show and no way to rate
    settings({ showOnPages: true });
    expect(tile(slug, owner)).toMatchObject({ main: { source: 'bq' }, form: null });
  });

  it('an unrated coffee has a tile for the owner only', () => {
    const { slug } = rated(null, null);
    settings({ siteOn: true });
    expect(tile(slug)).toBeNull();
    expect(tile(slug, owner)).toEqual({
      main: null, other: null, comment: null, otherComment: null, hiddenFromVisitors: false,
      form: { scale: { min: 1, max: 10, step: 0.5 }, zeroIsScore: false, value: '', comment: '' }
    });
  });

  it('a visitor never gets the form, the hidden comment or a private one', () => {
    const { slug } = rated(8.37, 7, 'MINE', 'THEIRS');
    settings({ siteOn: true });
    const hidden = tile(slug);
    expect(hidden).toMatchObject({ comment: null, otherComment: null, form: null });
    expect(JSON.stringify(hidden)).not.toMatch(/MINE|THEIRS|8\.37/);
    settings({ siteOn: true, commentsPublic: true });
    expect(tile(slug)).toMatchObject({ comment: 'MINE', otherComment: null, form: null });
    expect(JSON.stringify(tile(slug))).not.toContain('THEIRS');
    expect(tile(slug, owner)).toMatchObject({ comment: 'MINE', otherComment: 'bq', form: { value: '8.5', comment: 'MINE' } });
    settings({ siteOn: true, wins: 'bq' });
    expect(tile(slug, owner)).toMatchObject({ comment: 'THEIRS', otherComment: 'site' });
  });

  it('rate and restoreRating refuse a visitor', async () => {
    const { id, slug } = rated(9, null, 'keep');
    settings({ siteOn: true });
    const fields = { rating: '5', comment: 'no', scale: '1-10-0.5', before: '{"rating":1,"comment":null}', after: '{"rating":9,"comment":"keep"}' };
    await expect(async () => actions.rate(post(slug, fields, visitor))).rejects.toMatchObject({ status: 401 });
    await expect(async () => actions.restoreRating(post(slug, fields, visitor))).rejects.toMatchObject({ status: 401 });
    expect(stored(id)).toEqual({ rating: 9, comment: 'keep' });
  });

  it('rate saves and returns before and after; restoreRating puts before back once', async () => {
    const { id, slug } = rated(8.37, null, 'old');
    settings({ siteOn: true });
    const saved = await actions.rate(post(slug, { rating: '7', comment: 'new', scale: '1-10-0.5' }));
    expect(saved).toEqual({ before: { rating: 8.37, comment: 'old' }, after: { rating: 7, comment: 'new' } });
    const undo = { before: JSON.stringify({ rating: 8.37, comment: 'old' }), after: JSON.stringify({ rating: 7, comment: 'new' }) };
    expect(await actions.restoreRating(post(slug, undo))).toEqual({ success: true });
    expect(stored(id)).toEqual({ rating: 8.37, comment: 'old' });
    const again = await actions.restoreRating(post(slug, undo));
    expect(again).toMatchObject({ status: 409, data: { error: "This rating changed since, so it can't be undone." } });
  });

  it('posting an empty rating alone removes it and keeps the comment', async () => {
    const { id, slug } = rated(9, null, 'keep');
    settings({ siteOn: true });
    await actions.rate(post(slug, { rating: '', scale: '1-10-0.5' }));
    expect(stored(id)).toEqual({ rating: null, comment: 'keep' });
  });

  it('a comment posted alone keeps a rating stored since the page loaded, and the reverse', async () => {
    const { id, slug } = rated(9, null, 'old');
    settings({ siteOn: true });
    getDb().prepare(`UPDATE coffees SET rating = 6 WHERE id = ?`).run(id); // saved elsewhere
    await actions.rate(post(slug, { comment: 'new' }));
    expect(stored(id)).toEqual({ rating: 6, comment: 'new' });
    getDb().prepare(`UPDATE coffees SET rating_comment = 'elsewhere' WHERE id = ?`).run(id);
    await actions.rate(post(slug, { rating: '7', scale: '1-10-0.5' }));
    expect(stored(id)).toEqual({ rating: 7, comment: 'elsewhere' });
  });

  it('rate refuses what the form cannot store', async () => {
    const { id, slug } = rated(9, null);
    settings({ siteOn: true });
    expect(await actions.rate(post(slug, { rating: '4.2', scale: '1-10-0.5' }))).toMatchObject({ status: 400, data: { error: 'Use 1 to 10 in steps of 0.5.' } });
    expect(await actions.rate(post(slug, { rating: '4', scale: '1-5-0.25' }))).toMatchObject({ status: 400 });
    expect(stored(id)).toEqual({ rating: 9, comment: null });
  });

  it.each([
    'nonsense', 'null', '{"rating":11,"comment":null}', '{"rating":-1,"comment":null}', '{"rating":"9","comment":null}',
    '{"comment":null}', '{"rating":5,"comment":3}', JSON.stringify({ rating: 5, comment: 'x'.repeat(2001) })
  ])('restoreRating refuses a posted before of %s', async (before) => {
    const { id, slug } = rated(9, null);
    const r = await actions.restoreRating(post(slug, { before, after: '{"rating":9,"comment":null}' }));
    expect(r).toMatchObject({ status: 400 });
    expect(stored(id)).toEqual({ rating: 9, comment: null });
  });
});
