import { describe, it, expect } from 'vitest';
import { setBrewingZone } from '#lib/localDate.ts';
import { OWN_DATA_ONLY } from '#lib/gear.ts';
import { createDb } from '../db';
import { createCoffee } from '../coffees';
import { saveGearDetails, setOwned } from '../gearDetails';
import { saveGrinderBurrs } from '../burrs';
import { loadBrewRows, withoutGear, loadGearClass, gearOptions, gearDefaults, coffeeGearDefaults, coffeeDetails, type BrewRow } from './load';

const db = createDb(':memory:');

setBrewingZone('America/Denver'); // createDb pins UTC for an empty db
let n = 0; // a unique second per brew (the importer's identity index)
const coffee = (roaster: string, name: string, o: { roast?: string | null; amount?: number | null; processing?: string | null; fs?: string | null; fe?: string | null } = {}) => {
  const id = createCoffee(db, { roaster, coffee_name: name, origin: 'Kenya', roast_level: 'Light', processing: o.processing ?? 'Washed',
    amount_g: o.amount === undefined ? 250 : o.amount, cost: 20, roast_date: o.roast === undefined ? '2026-09-01' : o.roast,
    frozen_start_date: o.fs ?? null, frozen_end_date: o.fe ?? null, rest_days_low: null, rest_days_high: null, image_url: null }).id;
  db.prepare(`INSERT INTO beanconqueror_beans (id, name, roaster, imported_at, coffee_id) VALUES (?, ?, ?, 'x', ?)`).run(`bean${id}`, name, roaster, id);
  return id;
};
db.exec(`INSERT INTO beanconqueror_grinders (id, name, bc_archived, imported_at) VALUES ('gz', 'ZP6', 0, 'x'), ('ga', 'A4Z', 1, 'x');
  INSERT INTO beanconqueror_methods (id, name, bc_archived, imported_at) VALUES ('v60', 'V60 - Cafec Abaca', 0, 'x'),
    ('gabi', 'Gabi Master A', 0, 'x'), ('orb', 'ORB Long Soup', 0, 'x'), ('old', 'Old Dripper - Old Filter', 1, 'x'),
    ('gr', 'Graycano - Sibarist Fast', 0, 'x');
  INSERT INTO beanconqueror_waters (id, name, imported_at) VALUES ('w1', 'Third Wave', 'x');
  INSERT INTO recipes (id, name, definition, created_at, updated_at) VALUES (1, 'Rec One', '{}', 'x', 'x');`);
const brew = (c: number, at: string, o: { mill?: string; method?: string; grind?: string | null; rating?: number | null; dose?: number | null;
  temp?: number | null; water?: number | null; best?: number; wid?: string | null } = {}) =>
  db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, mill_id, grind_setting, rating, ground_coffee_g,
      brew_temperature, water_amount_g, best_brew, water_id, imported_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'x')`)
    .run(`${at}T08:00:${String(n++).padStart(2, '0')}.000Z`, `bean${c}`, o.method ?? 'v60', o.mill ?? 'gz', o.grind === undefined ? '5.5' : o.grind,
      o.rating ?? 0, o.dose ?? 15, o.temp ?? 94, o.water ?? 250, o.best ?? 0, o.wid ?? null);

saveGearDetails(db, { kind: 'dripper', name: 'V60', values: { shape: 'Conical' }, imageUrl: null });
saveGearDetails(db, { kind: 'dripper', name: 'Gabi Master A', values: { shape: 'Flat bottom' }, imageUrl: null });
saveGearDetails(db, { kind: 'dripper', name: 'Graycano', values: { shape: 'Conical', ownData: OWN_DATA_ONLY }, imageUrl: null });
saveGearDetails(db, { kind: 'filter', name: 'Sibarist Fast', values: { ownData: OWN_DATA_ONLY }, imageUrl: null });

describe('loadBrewRows', () => {
  const a = coffee('Sey', 'Kiambu');
  brew(a, '2026-09-11', { rating: 9, best: 1, wid: 'w1' });
  brew(a, '2026-09-12', { grind: 'fine', rating: 0 });
  brew(a, '2026-09-13', { grind: '', mill: 'ga' });
  db.prepare(`INSERT INTO brew_recipe_matches (brew_id, recipe_id, how) VALUES (1, 1, 'match')`).run();
  const rows = loadBrewRows(db);

  it('joins coffee, gear, water, recipe; rating 0 -> null; best flag; rest days', () => {
    expect(rows[0]).toMatchObject({ id: 1, coffeeId: a, roaster: 'Sey', coffeeName: 'Kiambu', origin: 'Kenya', processGroup: 'Washed',
      roastLevel: 'Light', localTime: '2026-09-11T08:00', restDays: 10, grinder: 'ZP6', grind: '5.5', grindNum: 5.005, dripper: 'V60',
      filter: 'Cafec Abaca', tempC: 94, dose: 15, waterG: 250, water: 'Third Wave', recipeId: 1, recipeName: 'Rec One', rating: 9, best: true,
      decaf: false, grinderArchived: false, grinderGone: false, dripperArchived: false, filterArchived: false });
    expect(rows[1]).toMatchObject({ rating: null, best: false, recipeId: null, recipeName: null, water: null });
  });
  it('resolves the recipe slug server-side, with the id suffix on a clash', () => {
    expect(rows[0].recipeSlug).toBe('rec-one');
    // "Rec-One" slugs the same as "Rec One": the later recipe gets its id.
    db.prepare(`INSERT INTO recipes (id, name, definition, created_at, updated_at) VALUES (7, 'Rec-One', '{}', 'x', 'x')`).run();
    db.prepare(`INSERT INTO brew_recipe_matches (brew_id, recipe_id, how) VALUES (2, 7, 'match')`).run();
    const again = loadBrewRows(db);
    expect(again[0].recipeSlug).toBe('rec-one');
    expect(again[1].recipeSlug).toBe('rec-one-7');
    db.prepare(`DELETE FROM brew_recipe_matches WHERE brew_id = 2`).run();
    db.prepare(`DELETE FROM recipes WHERE id = 7`).run();
  });

  it('grindNum is null for blank or non-numeric grinds; archived flags set', () => {
    expect(rows[1].grindNum).toBeNull();
    expect(rows[2].grindNum).toBeNull();
    expect([rows[2].grinderArchived, rows[2].grinderGone]).toEqual([true, false]); // archived, still owned
  });
});

describe('burrs on brew rows', () => {
  // brews: ticked set A, nothing ticked before the default's day, nothing ticked after it
  const seeded = () => {
    const d = createDb(':memory:');
    d.exec(`INSERT INTO coffees (id, roaster, coffee_name, slug, created_at, updated_at) VALUES (1, 'r', 'c', 's', 'x', 'x');
      INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES ('b', 'c', 'x', 1);
      INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('g', 'ZP6', 'x');
      INSERT INTO beanconqueror_methods (id, name, imported_at) VALUES ('m', 'Machine', 'x');
      INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('t', 'm', 'Set A');
      INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, mill_id, bc_uuid, imported_at) VALUES
        ('2026-09-01T08:00:00.000Z', 'b', 'm', 'g', 'u1', 'x'), ('2026-09-02T08:00:00.000Z', 'b', 'm', 'g', 'u2', 'x'),
        ('2026-09-10T08:00:00.000Z', 'b', 'm', 'g', 'u3', 'x');
      INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES ('u1', 't');
      INSERT INTO tool_kinds (name, kind, updated_at) VALUES ('Set A', 'burrs', 'x');`);
    saveGrinderBurrs(d, 'ZP6', { sets: ['Set A', 'Set B'], history: [{ burrs: null, from: null }, { burrs: 'Set B', from: '2026-09-05' }] });
    return d;
  };

  it('carries the ticked set, else the default on the day, and the grind name; withoutGear blanks both', () => {
    const rows = loadBrewRows(seeded());
    expect(rows.map((r) => [r.burrs, r.grindOn])).toEqual([[['Set A'], 'ZP6, Set A'], [[], 'ZP6 stock burrs'], [['Set B'], 'ZP6, Set B']]);
    expect(withoutGear(rows).map((r) => [r.burrs, r.grindOn])).toEqual([[[], null], [[], null], [[], null]]);
  });

  it('a set no longer owned makes its brews gone, not archived', () => {
    const d = seeded();
    setOwned(d, 'burrs', 'Set A', false);
    expect(loadBrewRows(d).map((r) => [r.grinderGone, r.grinderArchived])).toEqual([[true, false], [false, false], [false, false]]);
  });

  // Only Set A has brews, so grindOn would be the bare grinder name.
  const onlyA = () => {
    const d = seeded();
    d.exec(`DELETE FROM beanconqueror_brews WHERE bc_uuid <> 'u1'`);
    setOwned(d, 'burrs', 'Set A', false);
    return d;
  };
  it('names a gone set even when it is the only one brewed, unless the grinder is gone too', () => {
    const d = onlyA();
    expect(loadBrewRows(d)[0]).toMatchObject({ grindOn: 'ZP6, Set A', grinderGone: true });
    setOwned(d, 'grinder', 'ZP6', false);
    expect(loadBrewRows(d)[0]).toMatchObject({ grindOn: 'ZP6', grinderGone: true });
  });
  it("doesn't let a gone set bring back a grinder archived in BQ", () => {
    const d = onlyA();
    d.exec(`UPDATE beanconqueror_grinders SET bc_archived = 1`);
    expect(loadBrewRows(d)[0]).toMatchObject({ grinderArchived: true, grinderGone: false });
    setOwned(d, 'grinder', 'ZP6', false);
    expect(loadBrewRows(d)[0].grinderGone).toBe(true);
  });
});

describe('gear no longer owned', () => {
  // its own db: the shared one above must stay fully owned
  const seeded = (...off: ['grinder' | 'dripper' | 'filter', string][]) => {
    const d = createDb(':memory:');
    d.exec(`INSERT INTO coffees (id, roaster, coffee_name, slug, created_at, updated_at) VALUES (1, 'r', 'c', 's', 'x', 'x');
      INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES ('b', 'c', 'x', 1);
      INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('g', 'ZP6', 'x');
      INSERT INTO beanconqueror_methods (id, name, imported_at) VALUES ('v60', 'V60 - Cafec Abaca', 'x');
      INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, mill_id, imported_at) VALUES ('2026-10-01T15:00:00.000Z', 'b', 'v60', 'g', 'x');`);
    for (const [kind, name] of off) setOwned(d, kind, name, false);
    const rows = loadBrewRows(d), o = gearOptions(rows, '2026-10-28'), one = gearOptions(rows, '2026-10-28', 'V60');
    return { rows: rows.length, gone: rows[0].grinderGone, grinders: o.grinders, drippers: [...o.drippers, ...o.otherDrippers], filters: [...o.filters, ...o.otherFilters],
      forDripper: [...one.filters, ...one.otherFilters], defaults: gearDefaults(rows), coffee: coffeeGearDefaults(rows, rows) };
  };
  const all = { grinder: 'ZP6', dripper: 'V60', filter: 'Cafec Abaca' };
  it.each([
    ['grinder', 'ZP6'], ['dripper', 'V60'], ['filter', 'Cafec Abaca']
  ] as const)('a %s leaves its own lists and defaults only; the brew stays as evidence', (kind, name) => {
    const want = { ...all, [kind]: null };
    expect(seeded([kind, name])).toEqual({
      rows: 1, gone: kind === 'grinder', grinders: kind === 'grinder' ? [] : ['ZP6'], drippers: kind === 'dripper' ? [] : ['V60'],
      filters: kind === 'filter' ? [] : ['Cafec Abaca'], forDripper: kind === 'filter' ? [] : ['Cafec Abaca'], defaults: want, coffee: want
    });
  });
});

describe('loadGearClass', () => {
  const g = loadGearClass(db);
  it('pools conical drippers, keeps others by name', () => {
    expect(g.dripper('V60')).toBe('cone');
    expect(g.dripper('Gabi Master A')).toBe('Gabi Master A');
    expect(g.dripper('ORB Long Soup')).toBe('ORB Long Soup');
    expect(g.dripper('Graycano')).toBe('Graycano'); // ownData beats Conical
  });
  it('filters pool as any unless ownData', () => {
    expect(g.filter('Cafec Abaca')).toBe('any');
    expect(g.filter('Sibarist Fast')).toBe('Sibarist Fast');
  });
});

const row = (o: Partial<BrewRow>): BrewRow => ({ id: 0, coffeeId: 1, slug: 's', roaster: 'r', coffeeName: 'c', origin: null, processGroup: 'Washed',
  roastLevel: null, localTime: '2026-10-01T08:00', restDays: null, grinder: null, grind: null, grindNum: null, dripper: null, filter: null,
  tempC: null, dose: null, waterG: null, water: null, recipeId: null, recipeName: null, rating: null, best: false, notes: null, decaf: false,
  grinderArchived: false, grinderGone: false, dripperArchived: false, filterArchived: false, ...o });

describe('gearOptions / gearDefaults', () => {
  const rows = [
    row({ localTime: '2024-01-01T08:00', grinder: 'Ancient', dripper: 'Ancient' }),
    row({ localTime: '2026-06-01T08:00', grinder: 'A', dripper: 'D1', filter: 'F1' }),
    row({ localTime: '2026-09-01T08:00', grinder: 'B', dripper: 'D2', filter: 'F1', dripperArchived: true, filterArchived: true }),
    row({ localTime: '2026-10-01T08:00', grinder: 'B', dripper: 'D1', filter: 'F2', grinderArchived: true }),
    row({ localTime: '2026-10-02T08:00', grinder: 'A', dripper: 'D1', filter: 'F2' })
  ];
  it('lists last-365-day gear, most recent first, skipping archived', () => {
    expect(gearOptions(rows, '2026-10-28')).toMatchObject({ grinders: ['A', 'B'], drippers: ['D1'], filters: ['F2', 'F1'] });
    expect(gearOptions(rows, '2026-10-28')).toMatchObject({ otherDrippers: ['Ancient'], otherFilters: [] });
  });
  it('defaults to the most used of the last 30, skipping archived', () => {
    expect(gearDefaults(rows)).toEqual({ grinder: 'A', dripper: 'D1', filter: 'F2' });
    expect(gearDefaults(rows, 'D1').filter).toBe('F2');
    expect(gearDefaults([])).toEqual({ grinder: null, dripper: null, filter: null });
  });
});

describe('gearDefaults filter follows the dripper', () => {
  const rows = [
    ...[1, 2, 3].map((i) => row({ localTime: `2026-09-0${i}T08:00`, dripper: 'CT62', filter: 'Abaca' })),
    ...[1, 2].map((i) => row({ localTime: `2026-10-0${i}T08:00`, dripper: 'Graycano', filter: 'Sibarist' })),
    row({ localTime: '2026-10-03T08:00', dripper: 'Graycano', filter: 'Abaca', dripperArchived: true, filterArchived: true }),
    row({ localTime: '2026-10-04T08:00', dripper: 'Other', filter: null })
  ];
  it('uses the chosen dripper\'s most used filter, else the global one', () => {
    expect(gearDefaults(rows).filter).toBe('Abaca');
    expect(gearDefaults(rows, 'Graycano')).toMatchObject({ dripper: 'CT62', filter: 'Sibarist' });
    expect(gearDefaults(rows, 'Other').filter).toBe('Abaca'); // no filter on file: global
  });
});

describe('coffeeGearDefaults / filters follow the dripper', () => {
  const rows = [
    ...[1, 2, 3].map((i) => row({ localTime: `2026-10-0${i}T08:00`, grinder: 'A', dripper: 'D1', filter: 'F1' })),
    row({ localTime: '2026-10-04T08:00', grinder: 'B', dripper: 'D2', filter: 'F2' }),
    row({ localTime: '2026-10-05T08:00', grinder: 'B', dripper: 'D2', filter: 'F3' })
  ];
  const mine = rows.slice(3, 4); // this coffee: one brew on B / D2 / F2
  it('this coffee\'s own most used gear wins; with no brews the global defaults stand', () => {
    expect(coffeeGearDefaults(rows, mine)).toEqual({ grinder: 'B', dripper: 'D2', filter: 'F2' });
    expect(coffeeGearDefaults(rows, [])).toEqual(gearDefaults(rows));
    expect(coffeeGearDefaults(rows, mine, 'D1')).toEqual({ grinder: 'B', dripper: 'D2', filter: 'F1' }); // the pick changes the filter default, never the dripper default (URL omits defaults)
  });
  it('options.filters lists only the filters used with the dripper', () => {
    expect(gearOptions(rows, '2026-10-28', 'D2').filters).toEqual(['F3', 'F2']);
    expect(gearOptions(rows, '2026-10-28', 'D2').otherFilters).toEqual([]); // no gear classes given: no siblings
    expect(gearOptions(rows, '2026-10-28', 'D1').filters).toEqual(['F1']);
    expect(gearOptions(rows, '2026-10-28').filters).toEqual(['F3', 'F2', 'F1']);
  });
});

describe('filters per dripper (round 7)', () => {
  const gcs = { dripper: (n: string | null) => (['C1', 'C2', 'C3'].includes(n ?? '') ? 'cone' : (n ?? '')), filter: () => 'any' };
  const rows = [
    ...[1, 2].map((i) => row({ localTime: `2026-03-0${i}T08:00`, dripper: 'C1', filter: 'Paper' })),
    row({ localTime: '2026-03-05T08:00', dripper: 'C1', filter: 'Stray' }), // one old brew: a one-off
    row({ localTime: '2026-10-20T08:00', dripper: 'C1', filter: 'Fresh' }), // one brew, but recent: kept
    ...[1, 2].map((i) => row({ localTime: `2026-04-0${i}T08:00`, dripper: 'C2', filter: 'Thin' })),
    row({ localTime: '2026-04-05T08:00', dripper: 'C2', filter: 'Odd' }),
    ...[1, 2].map((i) => row({ localTime: `2026-05-0${i}T08:00`, dripper: 'Flat', filter: 'Mixed' })),
    ...[1, 2].map((i) => row({ localTime: `2026-04-1${i}T08:00`, dripper: 'C3', filter: 'Thin' })),
    row({ localTime: '2026-06-01T08:00', dripper: 'Old', filter: 'Gone', dripperArchived: true, filterArchived: true })
  ];
  it('chips drop one-offs; other = same-class drippers\' filters only, never the whole list', () => {
    expect(gearOptions(rows, '2026-10-28', 'C1', gcs)).toMatchObject({ filters: ['Fresh', 'Paper'], otherFilters: ['Thin'] }); // Thin: C2 and C3; Odd is C2 alone and a one-off
    expect(gearOptions(rows, '2026-10-28', 'C2', gcs)).toMatchObject({ filters: ['Thin'], otherFilters: [] }); // Paper and Fresh come from C1 alone
    expect(gearOptions(rows, '2026-10-28', 'Flat', gcs)).toMatchObject({ filters: ['Mixed'], otherFilters: [] }); // no siblings: no Other
  });
});

describe('filterFits and Other from the gear details (round 7)', () => {
  const d = (name: string, shape?: string, size?: string) => saveGearDetails(db, { kind: 'dripper', name, values: { ...(shape ? { shape } : {}), ...(size ? { size } : {}), brand: 'x' }, imageUrl: null });
  const f = (name: string, shape?: string, fits?: string) => saveGearDetails(db, { kind: 'filter', name, values: { ...(shape ? { shape } : {}), ...(fits ? { fits } : {}), brand: 'x' }, imageUrl: null });
  d('FCone1', 'Conical', '01'); d('FCone2', 'Conical', '02'); d('FHybrid', 'Hybrid'); d('FFlat', 'Flat bottom', '01'); d('FNone');
  d('FOwn', 'Conical', '01'); saveGearDetails(db, { kind: 'dripper', name: 'FOwn', values: { shape: 'Conical', size: '01', ownData: OWN_DATA_ONLY }, imageUrl: null });
  f('Cone1', 'Cone', '01'); f('Cone2', 'Cone', '02'); f('Wave155', 'Wave', '155'); f('Basket155', 'Flat-bottom basket', '155'); f('NoShape');
  const fits = loadGearClass(db).filterFits!;
  it('conical takes cones, wave takes waves, flat bottom takes waves or baskets, hybrid takes cones or waves', () => {
    expect(['Cone1', 'Wave155', 'Basket155'].map((x) => fits('FCone1', x))).toEqual([true, false, false]);
    expect(['Cone1', 'Wave155', 'Basket155'].map((x) => fits('FFlat', x))).toEqual([false, true, true]);
    expect(['Cone1', 'Wave155', 'Basket155'].map((x) => fits('FHybrid', x))).toEqual([true, true, false]);
  });
  it('sizes do not matter; own-data does not matter; a missing shape is unknown', () => {
    expect([fits('FCone1', 'Cone1'), fits('FCone1', 'Cone2'), fits('FCone2', 'Cone1'), fits('FCone2', 'Cone2')]).toEqual([true, true, true, true]);
    expect(fits('FOwn', 'Cone1')).toBe(true);
    expect(fits('FNone', 'Cone1')).toBeNull();
    expect(fits('FCone1', 'NoShape')).toBeNull();
  });
  it('Other lists the fitting filters that are not chips; unknown shapes fall back to the class rule', () => {
    const gc = { ...loadGearClass(db), dripper: (n: string | null) => n ?? '' }; // every dripper its own class: no siblings
    const rows = [row({ dripper: 'FCone1', filter: 'Cone1', localTime: '2026-10-20T08:00' }), row({ dripper: 'FCone2', filter: 'Cone2', localTime: '2026-10-20T08:00' }),
      row({ dripper: 'FFlat', filter: 'Wave155', localTime: '2026-10-20T08:00' }), row({ dripper: 'FCone1', filter: 'Basket155', localTime: '2026-10-20T08:00' }),
      row({ dripper: 'FNone', filter: 'NoShape', localTime: '2026-10-20T08:00' })];
    expect(gearOptions(rows, '2026-10-28', 'FCone1', gc).otherFilters).toEqual(['Cone2']);
    expect(gearOptions(rows, '2026-10-28', 'FCone2', gc).otherFilters).toEqual(['Cone1']); // an 01 paper fits an 02 cone
    expect(gearOptions(rows, '2026-10-28', 'FFlat', gc).otherFilters).toEqual(['Basket155']); // its Wave155 is a chip
    expect(gearOptions(rows, '2026-10-28', 'FNone', gc).otherFilters).toEqual([]);
  });
});

describe('decaf', () => {
  it('rows and details carry the coffee decaf flag', () => {
    const c = coffee('Sey', 'Decaf One');
    db.prepare('UPDATE coffees SET decaf = 1 WHERE id = ?').run(c);
    brew(c, '2026-10-15');
    expect(loadBrewRows(db).find((r) => r.coffeeId === c)!.decaf).toBe(true);
    expect(coffeeDetails(db, createSlug(c), '2026-10-20')!.decaf).toBe(true);
    expect(loadBrewRows(db)[0].decaf).toBe(false);
  });
});

describe('coffeeDetails', () => {
  it('nets logged doses (floored at 0) and freezer days', () => {
    const c = coffee('Sey', 'Detail', { roast: '2026-10-01', amount: 40, fs: '2026-10-05', fe: '2026-10-10' });
    brew(c, '2026-10-12', { dose: 15 });
    brew(c, '2026-10-13', { dose: 15 });
    expect(coffeeDetails(db, createSlug(c), '2026-10-20')).toMatchObject({ id: c, roaster: 'Sey', coffeeName: 'Detail', roastDate: '2026-10-01',
      restDays: 14, gramsLeft: 10, processing: 'Washed', origin: 'Kenya', roastLevel: 'Light' });
    brew(c, '2026-10-14', { dose: 30 });
    expect(coffeeDetails(db, createSlug(c), '2026-10-20')!.gramsLeft).toBe(0);
  });
  it('gramsLeft null without amount; unknown slug null', () => {
    const c = coffee('Sey', 'NoAmt', { amount: null });
    expect(coffeeDetails(db, createSlug(c), '2026-10-20')!.gramsLeft).toBeNull();
    expect(coffeeDetails(db, 'nope', '2026-10-20')).toBeNull();
  });
});
function createSlug(id: number): string {
  return (db.prepare(`SELECT slug FROM coffees WHERE id = ?`).get(id) as { slug: string }).slug;
}

describe('device papers (round 7, user: the Gabi only takes 155s; Aeropress papers never show for it)', () => {
  saveGearDetails(db, { kind: 'dripper', name: 'DGabi', values: { shape: 'Flat bottom' }, imageUrl: null });
  saveGearDetails(db, { kind: 'dripper', name: 'DOrb', values: { shape: 'Flat bottom' }, imageUrl: null });
  saveGearDetails(db, { kind: 'filter', name: 'D155', values: { shape: 'Flat-bottom basket', fits: '155' }, imageUrl: null });
  saveGearDetails(db, { kind: 'filter', name: 'DAero', values: { shape: 'Flat-bottom basket', fits: 'Standard Aeropress' }, imageUrl: null });
  it('a device paper is never offered by shape, and a device-paper-only dripper gets no Other', () => {
    const gc = { ...loadGearClass(db), dripper: (n: string | null) => n ?? '' };
    const rows = [row({ dripper: 'DGabi', filter: 'Mixed155', localTime: '2026-10-20T08:00' }), row({ dripper: 'DOrb', filter: 'DAero', localTime: '2026-10-20T08:00' }),
      row({ dripper: 'DGabi', filter: 'D155', localTime: '2025-01-01T08:00' })];
    expect(gearOptions(rows, '2026-10-28', 'DGabi', gc).otherFilters).toEqual(['D155']);
    expect(gearOptions(rows, '2026-10-28', 'DOrb', gc)).toMatchObject({ filters: ['DAero'], otherFilters: [] });
  });
});
