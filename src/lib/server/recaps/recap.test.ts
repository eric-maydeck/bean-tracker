import { afterAll, describe, it, expect, beforeAll, vi } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDb, setHouseholdSize } from '#lib/server/db.ts';
import { localToday } from '#lib/server/localToday.ts';
import { isKnownSlide, recap, recapTiles } from './recap';
import { freezeIds, frozenIds } from './store';
import { seedBrewers } from './testFixtures';

function seed(db: ReturnType<typeof createDb>, years: number[]) {
  const now = '2026-10-09T00:00:00.000Z';
  const roasters = ['A', 'B'];
  roasters.forEach((r, k) => {
    const id = db.prepare(`INSERT INTO coffees (roaster, coffee_name, slug, origin, created_at, updated_at) VALUES (?, ?, ?, ?, '2020-01-01', '2020-01-01')`)
      .run(r, `Bag ${r}`, `bag-${r}`, k ? 'Colombia' : 'Ethiopia').lastInsertRowid;
    db.prepare(`INSERT INTO beanconqueror_beans (id, name, roaster, imported_at, coffee_id) VALUES (?, ?, ?, ?, ?)`).run(`b${k}`, `Bag ${r}`, r, now, id);
  });
  const brew = db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, ground_coffee_g, brew_temperature, water_amount_g, rating, imported_at) VALUES (?, ?, 18, 93, 290, 8, ?)`);
  for (const y of years) for (let i = 0; i < 20; i++) brew.run(`${y}-06-${String(1 + (i % 8)).padStart(2, '0')}T${String(7 + (i % 14)).padStart(2, '0')}:10:00.000Z`, `b${i % 2}`, now);
}

describe('recap', () => {
  it('total first, personality last, no empty slides', () => {
    const db = createDb(':memory:');
    seed(db, [2025]);
    const r = recap(db, 2025, { today: '2026-02-01', preview: false })!;
    expect(r.slides[0].id).toBe('total');
    expect(r.slides.every((s) => s.big && s.context && s.tone)).toBe(true);
    expect(r.poster.title).toBe('2025 in coffee');
    expect(r.cover).toMatchObject({ title: '2025 in coffee', sub: 'Jun 1 to Jun 8' });
    expect(r.poster.footer).toBe('Picked from 20 brews across 2 bags and 2 roasters.');
    expect(r.slides.at(-1)!.id).toBe('you');
  });
  it('a 20-brew year gives a short recap', () => {
    const db = createDb(':memory:');
    seed(db, [2025]);
    const r = recap(db, 2025, { today: '2026-02-01', preview: false })!;
    expect(r.slides.length).toBeGreaterThanOrEqual(1);
    expect(r.slides.length).toBeLessThan(8);
  });
  it('null for a year without brews; reports the household size', () => {
    const db = createDb(':memory:');
    seed(db, [2025]);
    setHouseholdSize(db, 2);
    expect(recap(db, 2024, { today: '2026-02-01', preview: false })).toBeNull();
    expect(recap(db, 2025, { today: '2026-02-01', preview: false })!.householdSize).toBe(2);
  });
});

describe('recap per person companion', () => {
  const opts = { today: '2026-02-01', preview: false };
  const each = (r: NonNullable<ReturnType<typeof recap>>, id: string) => r.slides.find((s) => s.id === id)?.each;
  it('household > 1: the household figure is the big, the average rides along; only perPerson slides get one', () => {
    const db = createDb(':memory:');
    seed(db, [2025]);
    setHouseholdSize(db, 2);
    const r = recap(db, 2025, opts)!;
    const total = r.slides.find((s) => s.id === 'total')!;
    expect(total.big).toBe('20');
    expect(total.each).toBe('An average of 10 per person');
    expect(r.slides.filter((s) => s.each).map((s) => s.id).every((id) => ['total', 'busiest-day', 'spend'].includes(id))).toBe(true);
    expect(r.slides.some((s) => s.link.href.includes('people='))).toBe(false);
  });
  it('a household of one has no companion', () => {
    const db = createDb(':memory:');
    seed(db, [2025]);
    setHouseholdSize(db, 1);
    expect(recap(db, 2025, opts)!.slides.some((s) => s.each)).toBe(false);
  });
});

describe('recapTiles', () => {
  it('public sees open years only; admin also the current year as preview', () => {
    const db = createDb(':memory:');
    seed(db, [2026, 2027]);
    const pub = recapTiles(db, '2027-07-01', false);
    expect(pub.map((t) => [t.year, t.preview, t.href])).toEqual([[2026, false, '/recaps/2026']]);
    expect(frozenIds(db, 2027)).toBeNull();
    const adm = recapTiles(db, '2027-07-01', true);
    expect(adm.map((t) => [t.year, t.preview, t.href])).toEqual([[2027, true, '/recaps/2027?preview=1'], [2026, false, '/recaps/2026']]);
    expect(frozenIds(db, 2027)).toBeNull(); // a preview never freezes
    expect(adm[1].headlines.length).toBeGreaterThanOrEqual(2);
    expect(adm[1].headlines[0]).toEqual({ big: '20', label: 'brews' });
    expect(recapTiles(db, '2027-07-01', true, { start: '2026-01-01', end: '2026-12-31' }).map((t) => t.year)).toEqual([2026]);
    expect(recapTiles(db, '2027-07-01', true, { start: '2026-12-31', end: '2027-02-01' }).map((t) => t.year)).toEqual([2027, 2026]);
    expect(recapTiles(db, '2027-07-01', true, { start: '2025-01-01', end: '2025-12-31' })).toEqual([]);
    expect(recapTiles(db, '2027-07-01', true, { start: null, end: '2027-07-01' })).toHaveLength(2);
    expect(recapTiles(db, '2026-06-01', false)).toEqual([]);
    expect(frozenIds(db, 2026)).toBeNull(); // a public tile call leaves an open year unfrozen
  });
});

describe('freezing', () => {
  it('freezes on first public open; preview never freezes', () => {
    const db = createDb(':memory:');
    seed(db, [2026]);
    recap(db, 2026, { today: '2026-11-01', preview: true });
    expect(frozenIds(db, 2026)).toBeNull();
    const r = recap(db, 2026, { today: '2027-01-02', preview: false })!;
    expect(frozenIds(db, 2026)).toEqual(r.slides.filter((s) => s.id !== 'you').map((s) => s.id));
  });
  it('skips a frozen fact that is now null, keeping order', () => {
    const db = createDb(':memory:');
    seed(db, [2026]);
    freezeIds(db, 2026, ['total', 'decaf', 'streak']); // decaf now null: no decaf brews
    const r = recap(db, 2026, { today: '2027-01-02', preview: false })!;
    const ids = r.slides.map((s) => s.id);
    expect(ids.slice(0, 2)).toEqual(['total', 'streak']); // decaf stays out; facts with data follow
    expect(ids).not.toContain('decaf');
  });
});

describe('frozen ids gaining facts', () => {
  it('appends newly non-null facts after the frozen ones and persists them', () => {
    const db = createDb(':memory:');
    seed(db, [2026]);
    freezeIds(db, 2026, ['total', 'streak']);
    const ids = (r: NonNullable<ReturnType<typeof recap>>) => r.slides.filter((s) => s.id !== 'you').map((s) => s.id);
    const tile = recap(db, 2026, { today: '2027-01-02', preview: false, freeze: false })!;
    expect(ids(tile).slice(0, 2)).toEqual(['total', 'streak']);
    expect(ids(tile).length).toBeGreaterThan(2);
    expect(frozenIds(db, 2026)).toEqual(['total', 'streak']); // tiles never persist
    const r = recap(db, 2026, { today: '2027-01-02', preview: false })!;
    expect(ids(r)).toEqual(ids(tile));
    expect(frozenIds(db, 2026)).toEqual(ids(r));
  });
});

describe('route load', () => {
  // The seed brews in June, so a run early in the year would have none yet.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-15T12:00:00Z') });
  afterAll(() => { vi.useRealTimers(); });
  const cur = Number(localToday().slice(0, 4));
  let load: (a: unknown) => unknown;
  beforeAll(async () => {
    process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'recap-'));
    const { getDb } = await import('#lib/server/db.ts');
    seed(getDb(), [cur - 1, cur]);
    load = (await import('../../../routes/users/[username]/recaps/[year]/+page.server')).load as never;
  });
  const call = (year: string, q: string, canSeePrivate: boolean) => {
    try { return load({ params: { year }, url: new URL(`http://x/recaps/${year}${q}`), locals: { canSeePrivate, target: { visible: new Set(['recaps', 'gear']) } } }); } catch (e) { return e as { status: number }; }
  };
  it('404 for a bad year, an unopened year, a public preview, a year without brews', () => {
    expect(call('abc', '', false)).toMatchObject({ status: 404 });
    expect(call(String(cur), '', true)).toMatchObject({ status: 404 });
    expect(call(String(cur), '?preview=1', false)).toMatchObject({ status: 404 });
    expect(call(String(cur - 5), '', true)).toMatchObject({ status: 404 });
  });
  it('opened year is public; admin previews the current year', () => {
    expect(call(String(cur - 1), '', false)).toMatchObject({ recap: { year: cur - 1, preview: false } });
    expect(call(String(cur), '?preview=1', true)).toMatchObject({ recap: { preview: true }, state: { preview: true } });
  });
});

describe('gear hidden (#326)', () => {
  const opts = { today: '2027-01-02', preview: false };
  const seeded = () => {
    const db = createDb(':memory:');
    seed(db, [2026]);
    seedBrewers(db);
    return db;
  };
  const ids = (r: NonNullable<ReturnType<typeof recap>>) => r.slides.map((s) => s.id);
  it('no go-to brewer card and no brewer name; the other cards match the owner', () => {
    const db = seeded();
    const hidden = recap(db, 2026, { ...opts, hideGear: true })!;
    expect(ids(hidden)).not.toContain('top-dripper');
    expect(JSON.stringify(hidden)).not.toContain('Leak');
    freezeIds(db, 2026, ['top-dripper', 'total']); // top-dripper is in the tiles' headlines
    expect(JSON.stringify(recapTiles(db, opts.today, false, undefined, true))).not.toContain('Leak');
    expect(JSON.stringify(recapTiles(db, opts.today, false))).toContain('Leak');
    const own = recap(db, 2026, { ...opts, freeze: false })!;
    expect(ids(own)).toContain('top-dripper');
    const rest = (r: typeof own) => r.slides.filter((s) => s.id !== 'top-dripper' && s.id !== 'you');
    expect(rest(recap(db, 2026, { ...opts, hideGear: true })!).map((s) => ({ ...s, tone: null }))).toEqual(rest(own).map((s) => ({ ...s, tone: null })));
  });
  it('a first open with gear hidden saves no card list; the owner then saves one with the brewer card', () => {
    const db = seeded();
    recap(db, 2026, { ...opts, hideGear: true });
    expect(frozenIds(db, 2026)).toBeNull();
    recap(db, 2026, opts);
    expect(frozenIds(db, 2026)).toContain('top-dripper');
  });
  it('a saved list keeps its order and is left as it is', () => {
    const db = seeded();
    freezeIds(db, 2026, ['streak', 'top-dripper', 'total']);
    const stored = () => db.prepare(`SELECT value FROM app_meta WHERE key = 'recap_ids_2026'`).get();
    const before = stored();
    expect(ids(recap(db, 2026, { ...opts, hideGear: true })!).slice(0, 2)).toEqual(['streak', 'total']);
    expect(stored()).toEqual(before);
  });
});

describe('isKnownSlide', () => {
  it('accepts the cover, poster, personality and pool facts; rejects anything else', () => {
    for (const id of ['cover', 'poster', 'you', 'total', 'busiest-day']) expect(isKnownSlide(id)).toBe(true);
    for (const id of ['nope', 'total2', 'Total', '']) expect(isKnownSlide(id)).toBe(false);
  });
});
