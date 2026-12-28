import { describe, expect, it } from 'vitest';
import { BREWER_DEFAULTS, brewerDefaults, brewerTypes, materialRow, customBrewerRules, customBrewers, normValue, parseBrewerRules, resolveBrewers, type BrewerRules, type BrewerSection, type PickBrewer } from './brewers';
import { customId } from './custom';

let next = 1;
const b = (name: string, section: BrewerSection = 'drippers', groups: PickBrewer['groups'] = {}, extra: Partial<PickBrewer> = {}): PickBrewer => ({
  id: next++, name, sub: '', image: null, fill: null, key: name, brand: null, section, typeLabel: '', archived: false, groups, brews: 0, lastUsed: '2026-01-01',
  info: { size: null, heating: null, groupSize: null, rating: null, favorite: null }, ...extra
});
const rules = (r: Partial<BrewerRules> = {}): BrewerRules => ({ ...BREWER_DEFAULTS, critSuccessOn: false, critFailOn: false, ...r });
const names = (list: PickBrewer[]) => list.map((x) => x.name);
const pool = (list: PickBrewer[], r: Partial<BrewerRules> = {}, out: number[] = []) => names(resolveBrewers(list, rules(r), new Set(out)).pool);
const rows = (list: PickBrewer[], section: BrewerSection, r: Partial<BrewerRules> = {}) => brewerTypes(list, rules(r)).find((t) => t.section === section)!;

const kit = () => [
  b('v60', 'drippers', { shape: 'Conical', material: 'Plastic' }),
  b('origami', 'drippers', { shape: 'Conical', material: 'Ceramic' }),
  b('kalita', 'drippers', { shape: 'Flat bottom', material: 'Ceramic' }),
  b('linea', 'machines', { machineStyle: 'Espresso' }),
  b('press', 'brewers', { brewType: 'Immersion' })
];

describe('pool', () => {
  it('all mode ignores types and values', () => {
    expect(pool(kit(), { typesOff: ['drippers'], valuesOff: { shape: ['conical'] } })).toHaveLength(5);
  });

  it('a specific crit that is archived (rule off) or out for today is not offered', () => {
    const list = [b('a'), b('old', 'drippers', {}, { archived: true }), b('gone')];
    const [, old, gone] = list;
    const r = rules({ critSuccessOn: true, critSuccessMode: 'specific', critSuccess: [old.id], critFailOn: true, critFailMode: 'specific', critFail: [gone.id] });
    const got = resolveBrewers(list, r, new Set([gone.id]));
    expect([names(got.pool), got.success, got.fail]).toEqual([['a'], [], []]);
  });

  it('by type needs every row on', () => {
    expect(pool(kit(), { mode: 'type', typesOff: ['machines', 'brewers'], valuesOff: { shape: ['conical'], material: ['plastic'] } })).toEqual(['kalita']);
  });

  it('checks a brewer only against the rows of its section', () => {
    const list = [...kit(), b('odd', 'machines', { shape: 'Conical' })];
    expect(pool(list, { mode: 'type', typesOff: ['drippers'], valuesOff: { shape: ['conical'] } })).toContain('odd');
  });

  it('values match ignoring case and spaces', () => {
    const list = [b('a', 'drippers', { shape: ' Conical ' }), b('c', 'drippers', { shape: 'conical' }), b('d', 'drippers', { shape: 'Flat' })];
    expect(normValue(' Conical ')).toBe('conical');
    expect(rows(list, 'drippers').rows[0].values[0]).toEqual({ value: 'conical', label: 'Conical', count: 2, on: true });
    expect(pool(list, { mode: 'type', valuesOff: { shape: ['conical'] } })).toEqual(['d']);
  });

  it('a brewer with no value sits under Not set', () => {
    const list = [b('a'), b('c'), b('d', 'drippers', { shape: 'Flat' })];
    const [shape] = rows(list, 'drippers').rows;
    expect(shape.values.at(-1)).toEqual({ value: '', label: 'Not set', count: 2, on: true });
    expect(pool(list, { mode: 'type', valuesOff: { shape: [''] } })).toEqual(['d']);
  });

  it('a row with one value is hidden and never filters', () => {
    const list = [b('a', 'drippers', { shape: 'Conical' }), b('c', 'drippers', { shape: 'Conical' })];
    expect(rows(list, 'drippers').rows).toEqual([]);
    expect(pool(list, { mode: 'type', valuesOff: { shape: ['conical'] } })).toEqual(['a', 'c']);
  });

  it('a value new to the rules is on', () => {
    const list = [...kit(), b('glassy', 'drippers', { shape: 'Conical', material: 'Glass' })];
    expect(pool(list, { mode: 'type', valuesOff: { material: ['plastic', 'ceramic'] } })).toContain('glassy');
  });

  it('specific uses only the chosen ones', () => {
    const list = kit();
    expect(pool(list, { mode: 'specific', specific: [] })).toEqual([]);
    expect(pool(list, { mode: 'specific', specific: [list[2].id] })).toEqual(['kalita']);
  });

  it('archived is out unless included', () => {
    const list = [b('a'), b('old', 'drippers', {}, { archived: true })];
    for (const mode of ['all', 'type', 'specific'] as const) {
      const specific = list.map((x) => x.id);
      expect(pool(list, { mode, specific })).toEqual(['a']);
      expect(pool(list, { mode, specific, archived: true })).toEqual(['a', 'old']);
    }
    expect(rows(list, 'drippers').count).toBe(1);
    expect(rows(list, 'drippers', { archived: true }).count).toBe(2);
  });

  it('specific crits leave the pool and may be any allowed brewer, whatever the mode', () => {
    const list = [...kit(), b('old', 'drippers', {}, { archived: true })];
    const got = resolveBrewers(list, rules({ mode: 'specific', specific: [list[0].id, list[1].id], critSuccessOn: true, critSuccessMode: 'specific', critSuccess: [list[1].id, list[5].id], critFailOn: true, critFailMode: 'specific', critFail: [list[3].id] }), new Set());
    expect(names(got.pool)).toEqual(['v60']);
    expect(names(got.success)).toEqual(['origami']);
    expect(names(got.fail)).toEqual(['linea']);
  });

  it('spot crits take the first and last of the sorted pool', () => {
    const got = resolveBrewers(kit(), rules({ critSuccessOn: true, critFailOn: true, sort: 'name' }), new Set());
    expect(names(got.fail)).toEqual(['kalita']);
    expect(names(got.success)).toEqual(['v60']);
    expect(got.pool).toHaveLength(3);
  });

  it('sorts', () => {
    const list = [
      b('c', 'brewers', {}, { lastUsed: '2026-01-01', brews: 2 }),
      b('a', 'drippers', {}, { lastUsed: '2026-03-01', brews: 9 }),
      b('d', 'machines', {}, { lastUsed: '2026-02-01', brews: 1 }),
      b('e', 'drippers', {}, { lastUsed: '2026-02-15', brews: 5 })
    ];
    const by = (sort: BrewerRules['sort']) => pool(list, { sort }).join('');
    expect(by('unused-longest')).toBe('cdea');
    expect(by('recent')).toBe('aedc');
    expect(by('most')).toBe('aecd');
    expect(by('least')).toBe('dcea');
    expect(by('name')).toBe('acde');
    expect(by('type')).toBe('eadc');
    expect(names(list)).toEqual(['c', 'a', 'd', 'e']);
  });

  it('caps at 20 with sittingOut holding the rest; out ids are dropped', () => {
    const list = Array.from({ length: 23 }, (_, i) => b(`n${String(i).padStart(2, '0')}`));
    const got = resolveBrewers(list, rules({ sort: 'name' }), new Set([list[0].id]));
    expect(got.pool).toHaveLength(20);
    expect(got.pool[0].name).toBe('n01');
    expect(names(got.sittingOut)).toEqual(['n21', 'n22']);
  });
});

describe('brewerTypes', () => {
  it('always lists all 3 sections, values by count then label', () => {
    const got = brewerTypes([...kit(), b('x', 'drippers', { material: 'Brass' })], rules({ typesOff: ['machines'], valuesOff: { material: ['ceramic'] } }));
    expect(got.map((t) => [t.section, t.count, t.on])).toEqual([['drippers', 4, true], ['machines', 1, false], ['brewers', 1, true]]);
    expect(got[0].rows.map((r) => [r.label, r.values.map((v) => `${v.label} ${v.count} ${v.on}`)])).toEqual([
      ['Shape', ['Conical 2 true', 'Flat bottom 1 true', 'Not set 1 true']]
    ]);
  });

  it('one material row covers every checked type but machines, and filters them all', () => {
    const list = [b('graycano', 'drippers', { material: 'Metal' }), b('v60', 'drippers', { material: 'Tritan' }), b('oxo', 'brewers', { brewType: 'Soup', material: 'Tritan' }), b('press', 'brewers', { brewType: 'Immersion' }), b('linea', 'machines')];
    const show = (r: Partial<BrewerRules>) => materialRow(list, rules(r))?.values.map((v) => `${v.label} ${v.count} ${v.on}`);
    expect(show({ valuesOff: { material: ['tritan'] } })).toEqual(['Tritan 2 false', 'Metal 1 true', 'Not set 1 true']);
    expect(show({ typesOff: ['drippers'] })).toEqual(['Tritan 1 true', 'Not set 1 true']);
    expect(pool(list, { mode: 'type', valuesOff: { material: ['tritan', ''] } })).toEqual(['graycano', 'linea']);
    expect(materialRow(list.slice(0, 1), rules())).toBeNull();
    expect(pool(list.slice(0, 1), { mode: 'type', valuesOff: { material: ['metal'] } }), 'no row, no filter').toEqual(['graycano']);
  });

  it('a section with no brewers is not on', () => {
    expect(rows([b('a')], 'machines')).toEqual({ section: 'machines', count: 0, on: false, rows: [] });
  });

  it('counts and rows ignore mode, out choices and switches', () => {
    const list = kit();
    const view = brewerTypes(list, rules());
    const off = brewerTypes(list, rules({ mode: 'specific', valuesOff: { shape: ['conical'] } }));
    expect(off.map((t) => [t.count, t.rows.map((r) => r.values.map((v) => v.count))])).toEqual(view.map((t) => [t.count, t.rows.map((r) => r.values.map((v) => v.count))]));
  });
});

describe('rules', () => {
  it('parseBrewerRules(null) equals the defaults', () => {
    expect(parseBrewerRules(null)).toEqual(BREWER_DEFAULTS);
    expect(JSON.stringify(parseBrewerRules(null))).toBe(JSON.stringify(BREWER_DEFAULTS));
    expect(BREWER_DEFAULTS).toMatchObject({ mode: 'all', archived: false, sort: 'unused-longest', repeats: true });
    expect(BREWER_DEFAULTS).not.toHaveProperty('categories');
  });

  it('junk falls back per field', () => {
    expect(parseBrewerRules({ mode: 'x', typesOff: ['x'], valuesOff: { shape: 'x', foo: [] }, specific: 'x', archived: 1, sort: 'x' })).toEqual(BREWER_DEFAULTS);
  });

  it('keeps good values', () => {
    const good = { ...BREWER_DEFAULTS, mode: 'type', typesOff: ['machines'], valuesOff: { shape: ['conical', ''] }, specific: [3], archived: true, sort: 'most', repeats: false };
    expect(parseBrewerRules(good)).toEqual(good);
    expect(parseBrewerRules({ valuesOff: { shape: [' Conical', 'conical', 4] } }).valuesOff).toEqual({ shape: ['conical'] });
  });

  it('an id in both crit lists stays only in success', () => {
    const got = parseBrewerRules({ critSuccess: [1], critFail: [1, 2] });
    expect([got.critSuccess, got.critFail]).toEqual([[1], [2]]);
  });

  it('spot crits default on only with 5 or more', () => {
    expect(brewerDefaults(4)).toMatchObject({ critSuccessOn: false, critFailOn: false, repeats: true });
    expect(brewerDefaults(5)).toMatchObject({ critSuccessOn: true, critFailOn: true, repeats: true });
  });
});

describe('a typed list', () => {
  const list = () => customBrewers(['Zed', 'Moka pot', 'Aero']);

  it('makes plain brewers', () => {
    expect(list()[0]).toEqual({
      id: customId('Zed'), name: 'Zed', key: '', sub: '', brand: null, image: null, fill: null, section: 'brewers', typeLabel: '', archived: false, groups: {}, brews: 0,
      lastUsed: '2000-01-01', info: { size: null, heating: null, groupSize: null, rating: null, favorite: null }
    });
  });

  it('keeps the list order, reversed by recent, up to 100 names', () => {
    const r = customBrewerRules(rules());
    expect(pool(list(), r)).toEqual(['Zed', 'Moka pot', 'Aero']);
    expect(pool(list(), { ...r, sort: 'recent' })).toEqual(['Aero', 'Moka pot', 'Zed']);
    const many = customBrewers(Array.from({ length: 100 }, (_, i) => `n${i}`));
    expect(many.every((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.lastUsed))).toBe(true);
    expect(many.map((x) => x.lastUsed)).toEqual(many.map((x) => x.lastUsed).sort());
    expect(new Set(many.map((x) => x.lastUsed)).size).toBe(100);
  });

  it('ignores type rules and sorts it has no data for', () => {
    for (const mode of ['type', 'specific'] as const) {
      const r = customBrewerRules(rules({ mode, typesOff: ['brewers'], valuesOff: { brewType: [''] }, sort: 'most' }));
      expect(r).toMatchObject({ mode: 'all', archived: true, sort: 'unused-longest' });
      expect(pool(list(), r)).toHaveLength(3);
    }
    for (const sort of ['recent', 'name', 'unused-longest'] as const) expect(customBrewerRules(rules({ sort })).sort).toBe(sort);
  });
});
