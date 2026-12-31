import { describe, it, expect } from 'vitest';
import { createDb } from '#lib/server/db.ts';
import type { BrewFact } from './facts';
import { setOwned, type GearDetail } from '#lib/server/gearDetails.ts';
import { gearArchive, gearPanel, statsLinks, trophyCase, type GearArchive } from './trophies';

let n = 0;
const brew = (o: Partial<BrewFact>): BrewFact => ({
  id: ++n, coffeeId: 1, localTime: '2026-09-15T08:00', localDate: '2026-09-15', backfilled: false, dose: null, rating: null, roaster: null,
  origin: null, processGroup: 'Washed', roastLevel: null, roastShown: null, roastDegrees: null, decaf: false, brewer: null, brewerType: 'pourover', group: 'filter', waterG: null, ratio: null,
  grind: null, dripper: null, filter: null, water: null, waterProfile: null, restDays: null, costPerBrew: null, brewTimeSeconds: null,
  bloomSeconds: null, grinder: null, hasNote: false, brewIndex: 0, tempC: null, ...o
});
const none: GearArchive = Object.fromEntries(['dripper', 'filter', 'basket', 'portafilter', 'tamper', 'puckscreen', 'grinder', 'accessory', 'burrs'].map((k) => [k, new Set()])) as unknown as GearArchive;
const T = '2026-10-22';
const ago = (d: number) => new Date(Date.parse(T) - d * 864e5).toISOString().slice(0, 10);

describe('trophyCase', () => {
  it('one card per dripper, grinder and filter, all brews, raw ratings', () => {
    const xs = [
      brew({ dripper: 'V60', filter: 'Abaca', grinder: 'ZP6', dose: 15, rating: 8, coffeeId: 1, localDate: '2026-10-01' }),
      brew({ dripper: 'V60', filter: 'Abaca', grinder: 'ZP6', dose: 16, rating: null, coffeeId: 2, localDate: '2026-10-20' }),
      brew({ dripper: 'V60', filter: 'Sibarist', grinder: null, dose: null, rating: 6, coffeeId: 1, localDate: '2026-10-21' })
    ];
    const v60 = trophyCase(xs, none, T).find((t) => t.key === 'dripper-v60')!;
    expect(v60).toMatchObject({ kind: 'dripper', name: 'V60', brews: 3, grams: 31, rating: 7, best: 8, bags: 2, days: 3,
      firstUsed: '2026-10-01', lastUsed: '2026-10-21', favorite: { name: 'Abaca', brews: 2 }, retired: false });
    expect(trophyCase(xs, none, T).map((t) => t.key)).toEqual(['grinder-zp6', 'dripper-v60', 'filter-abaca', 'filter-sibarist']);
  });
  it('accessories get their own card; the Stats gear panel leaves them out', () => {
    const xs = [brew({ dripper: 'Switch', filters: ['Abaca'], tools: { accessory: ['Switch base'] } })];
    const cards = trophyCase(xs, { ...none, tools: new Set(['Switch base']) }, T);
    expect(cards.find((t) => t.kind === 'accessory')).toMatchObject({ key: 'accessory-switch-base', name: 'Switch base', brews: 1, tool: true });
    expect(gearPanel(cards)!.map((c) => c.kind)).not.toContain('accessory');
  });
  it('burr sets get their own card; no Stats gear panel entry; a stats link only once the lab lists it (#189)', () => {
    const cards = trophyCase([brew({ dripper: 'V60', burrs: ['Burr set A'], tools: { burrs: ['Burr set A'] } })], { ...none, tools: new Set(['Burr set A']) }, T);
    expect(cards.find((t) => t.kind === 'burrs')).toMatchObject({ key: 'burrs-burr-set-a', tool: true, kindOptions: ['filter', 'burrs', 'accessory'] });
    expect(gearPanel(cards)!.map((c) => c.kind)).toEqual(['dripper']);
    const lab = (burrs: { slug: string; name: string }[]) => ({ grinders: [], burrs, machines: [], soupbrewers: [], baskets: [] }) as never;
    expect(statsLinks(cards, lab([]))['burrs-burr-set-a']).toBeUndefined();
    expect(statsLinks(cards, lab([{ slug: 'burr-set-a-2', name: 'Burr set A' }]))['burrs-burr-set-a']).toBe('/stats?burrs=burr-set-a-2'); // by name, the lab's slug
  });
  it('gear names that slug alike still get unique keys (a duplicate key crashes the Gear tab)', () => {
    const xs = ['Cafec Abaca', 'Cafec Abaca+', 'cafec abaca', 'Cafec-Abaca'].map((filter) => brew({ dripper: 'V60', filter }));
    expect(Object.fromEntries(trophyCase(xs, none, T).filter((t) => t.kind === 'filter').map((t) => [t.name, t.key]))).toEqual({
      'Cafec Abaca': 'filter-cafec-abaca', 'Cafec Abaca+': 'filter-cafec-abaca-plus',
      'Cafec-Abaca': 'filter-cafec-abaca-2', 'cafec abaca': 'filter-cafec-abaca-3'
    });
  });
  it('no rated brews: rating and best are null', () => {
    const t = trophyCase([brew({ dripper: 'V60', rating: null }), brew({ dripper: 'V60', rating: 0 })], none, T)[0];
    expect(t).toMatchObject({ rating: null, best: null });
    expect(t.sample).toMatchObject({ brews: 0, small: false }); // pooled(): no rated brews is no data, not low confidence
  });
  it('retired: archived, or last brew more than 90 days ago', () => {
    const at = (d: number, grinder = 'G') => trophyCase([brew({ grinder, localDate: ago(d) })], none, T)[0];
    expect(at(90).retired).toBe(false);
    expect(at(91).retired).toBe(true);
    const z = trophyCase([brew({ grinder: 'ZP6', localDate: T })], { ...none, grinder: new Set(['ZP6']) }, T)[0];
    expect(z).toMatchObject({ archived: true, retired: true });
  });
  it('no longer owned: retired even if used today, and out of the Stats gear panel', () => {
    const xs = [brew({ grinder: 'ZP6', localDate: T }), brew({ grinder: 'C40', localDate: T })];
    const cards = trophyCase(xs, { ...none, disowned: new Set(['grinder\0ZP6']) }, T);
    expect(cards.map((c) => [c.name, c.owned, c.retired])).toEqual([['C40', true, false], ['ZP6', false, true]]);
    expect(gearPanel(cards)!.map((c) => c.name)).toEqual(['C40']);
  });
  it('gearArchive reads the account\'s no-longer-owned gear and refreshes on a change', () => {
    const db = createDb(':memory:');
    expect([...gearArchive(db).disowned!]).toEqual([]);
    setOwned(db, 'grinder', 'ZP6', false);
    expect([...gearArchive(db).disowned!]).toEqual(['grinder\0ZP6']);
  });
  it('favorite ties break on mean rating, then name', () => {
    const d = (filter: string, rating: number) => brew({ dripper: 'V60', filter, rating });
    const fav = (xs: BrewFact[]) => trophyCase(xs, none, T).find((t) => t.key === 'dripper-v60')!.favorite;
    expect(fav([d('B', 6), d('A', 8)])).toEqual({ name: 'A', brews: 1 });
    expect(fav([d('B', 8), d('A', 8)])).toEqual({ name: 'A', brews: 1 });
  });
});

describe('trophyCase scope', () => {
  const xs = () => [
    brew({ id: 1, dripper: 'V60', filter: 'A', dose: 15, rating: 8, coffeeId: 1, localDate: '2026-06-01' }),
    brew({ id: 2, dripper: 'V60', filter: 'A', dose: 15, rating: 6, coffeeId: 2, localDate: '2026-10-10' }),
    brew({ id: 3, dripper: 'V60', filter: 'B', dose: 10, rating: 9, coffeeId: 2, localDate: '2026-10-20' }),
    brew({ id: 4, dripper: 'Old', dose: 15, rating: 7, coffeeId: 3, localDate: '2026-05-01' })
  ];
  const month = { start: '2026-10-01', end: T };
  it('Period scopes counts and ratings; first/last used and retired stay lifetime', () => {
    const ts = trophyCase(xs(), none, T, { period: month });
    const v60 = ts.find((t) => t.key === 'dripper-v60')!;
    expect(v60).toMatchObject({ brews: 2, grams: 25, rating: 7.5, best: 9, bags: 1, days: 2, favorite: { name: 'B', brews: 1 }, // 1 brew each: the higher-rated partner
      firstUsed: '2026-06-01', lastUsed: '2026-10-20', retired: false });
  });
  it('gear with no brew in the Period gets no card', () => {
    const ts = trophyCase(xs(), none, T, { period: month });
    expect(ts.map((t) => t.key)).not.toContain('dripper-old');
    expect(trophyCase(xs(), none, T).map((t) => t.key)).toContain('dripper-old');
  });
  it('retired is judged on all brews even when the Period is short', () => {
    const ts = trophyCase(xs(), none, T, { period: { start: '2026-05-01', end: '2026-05-31' } });
    expect(ts.map((t) => t.key)).toEqual(['dripper-old']);
    expect(ts[0].retired).toBe(true);
    const v = trophyCase(xs(), none, T, { period: { start: '2026-06-01', end: '2026-06-30' } })[0];
    expect(v).toMatchObject({ key: 'dripper-v60', brews: 1, retired: false, lastUsed: '2026-10-20' }); // last used is lifetime
  });
  it('the Ratings and Brews switches change only rating, best and sample', () => {
    const base = trophyCase(xs(), none, T, { period: { start: null, end: T } }).find((t) => t.key === 'dripper-v60')!;
    // Calibrated drops ratings before RATINGS_SETTLED_FROM; Once dialed nulls a brew's rating.
    const dialed = xs().map((b) => (b.id === 3 ? { ...b, rating: null, dialRating: 9 } : b));
    const sw = trophyCase(xs(), none, T, { ratings: 'all', scored: dialed }).find((t) => t.key === 'dripper-v60')!;
    expect(sw).toMatchObject({ rating: 7, best: 8, brews: base.brews, grams: base.grams, bags: base.bags, days: base.days, favorite: base.favorite });
    // The sample counts the dial-in brew (before the skip, like the other tabs); the average does not.
    expect(sw.sample).toMatchObject({ brews: 3, scored: 2 });
    const cal = trophyCase(xs(), none, T, { ratings: 'current' }).find((t) => t.key === 'dripper-old')!; // before the settled date
    expect(cal).toMatchObject({ brews: 1, grams: 15, rating: null, best: null });
  });
});

describe('gearArchive', () => {
  it('a grinder by its row; a dripper/filter only when every method parsing to it is archived', () => {
    const db = createDb(':memory:');
    const now = '2026-10-09T00:00:00.000Z';
    const m = db.prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, preparation_tools, bc_archived, imported_at) VALUES (?, ?, 'POUR OVER', '', ?, ?)`);
    m.run('m1', 'V60 - Abaca', 1, now);
    m.run('m2', 'V60 - Sibarist', 0, now);
    const g = db.prepare(`INSERT INTO beanconqueror_grinders (id, name, bc_archived, imported_at) VALUES (?, ?, ?, ?)`);
    g.run('g1', 'ZP6', 1, now);
    g.run('g2', 'C40', 0, now);
    const a = gearArchive(db);
    expect([...a.dripper]).toEqual([]);
    expect([...a.filter]).toEqual(['Abaca']);
    expect([...a.grinder]).toEqual(['ZP6']);
  });

  it('a filter tool is archived only when every method carrying it is archived; tools lists ticked names', () => {
    const db = createDb(':memory:');
    const m = db.prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, preparation_tools, bc_archived, imported_at) VALUES (?, ?, 'POUR OVER', '', ?, '2026-10-09')`);
    m.run('m1', 'V60 02', 1); m.run('m2', 'V60 03', 0);
    const t = db.prepare(`INSERT INTO beanconqueror_method_tools (uuid, method_id, name, archived, bc_created_at) VALUES (?, ?, ?, ?, ?)`);
    t.run('t1', 'm1', 'Cafec Abaca', 1, '2026-01-01'); t.run('t2', 'm2', 'Cafec Abaca', 0, '2026-02-01');
    db.prepare(`INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES ('b1', 't1')`).run();
    const a = gearArchive(db);
    expect(a.filter.has('Cafec Abaca')).toBe(false);
    expect(a.added!.get('filter\0Cafec Abaca')).toBe('2026-01-01');
    expect([...a.tools!]).toEqual(['Cafec Abaca']);
    db.prepare(`UPDATE beanconqueror_method_tools SET archived = 1`).run();
    expect(gearArchive(db).filter.has('Cafec Abaca')).toBe(true);
  });

  it('marks adjustable grinders on the archive and their trophies, no one else', () => {
    const db = createDb(':memory:');
    const g = db.prepare(`INSERT INTO beanconqueror_grinders (id, name, has_adjustable_speed, imported_at) VALUES (?, ?, ?, '2026-10-09')`);
    g.run('g1', 'ZP6', 1); g.run('g2', 'C40', 0);
    const a = gearArchive(db);
    expect([...a.adjustable!]).toEqual(['ZP6']);
    const t = trophyCase([brew({ dripper: 'V60', grinder: 'ZP6' }), brew({ dripper: 'V60', grinder: 'C40' })], a, T);
    expect(Object.fromEntries(t.map((c) => [c.key, c.adjustableSpeed]))).toEqual({ 'dripper-v60': false, 'grinder-zp6': true, 'grinder-c40': false });
  });

  describe('added', () => {
    const xs = () => [brew({ dripper: 'V60', grinder: 'ZP6', localDate: '2026-05-10', localTime: '2026-05-10T08:00' }),
      brew({ dripper: 'V60', grinder: 'ZP6', localDate: '2026-10-20', localTime: '2026-10-20T08:00' })];
    const withAdded = (e: [string, string][]): GearArchive => ({ ...none, added: new Map(e) });
    it('is the Bean Conqueror created date when it is earlier than the first brew', () => {
      const t = trophyCase(xs(), withAdded([['dripper\0V60', '2026-03-01T10:00:00.000Z']]), T).find((c) => c.key === 'dripper-v60')!;
      expect(t.added).toBe('2026-03-01T17:00:00.000Z'); // 10:00 local (MST)
    });
    it('is the first brew when it predates the Bean Conqueror created date', () => {
      const t = trophyCase(xs(), withAdded([['dripper\0V60', '2026-08-01T10:00:00.000Z']]), T).find((c) => c.key === 'dripper-v60')!;
      expect(t.added).toBe('2026-05-10T14:00:00.000Z'); // the first brew, 08:00 local (MDT)
    });
    it('falls back to the lifetime first brew, even when the Period starts later', () => {
      const t = trophyCase(xs(), none, T, { period: { start: '2026-10-01', end: T } }).find((c) => c.key === 'dripper-v60')!;
      expect(t.firstUsed).toBe('2026-05-10');
      expect(t.added).toBe('2026-05-10T14:00:00.000Z');
    });
    it('gearArchive takes the earliest of several methods, ignoring null dates', () => {
      const db = createDb(':memory:');
      const m = db.prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, preparation_tools, bc_created_at, imported_at) VALUES (?, ?, 'POUR OVER', '', ?, '2026-10-09')`);
      m.run('m1', 'V60 - Abaca', '2026-04-02T09:00:00.000Z');
      m.run('m2', 'V60 - Sibarist', '2026-02-11T09:00:00.000Z');
      m.run('m3', 'V60 - Cloth', null);
      db.prepare(`INSERT INTO beanconqueror_grinders (id, name, bc_created_at, imported_at) VALUES ('g1', 'ZP6', NULL, '2026-10-09')`).run();
      const a = gearArchive(db);
      expect(a.added!.get('dripper\0V60')).toBe('2026-02-11T09:00:00.000Z'); // raw wall time, converted when a card reads it
      expect(a.added!.get('filter\0Abaca')).toBe('2026-04-02T09:00:00.000Z');
      expect(a.added!.has('grinder\0ZP6')).toBe(false);
      expect(trophyCase(xs(), a, T).find((c) => c.key === 'grinder-zp6')!.added).toBe('2026-05-10T14:00:00.000Z'); // null date: first brew
    });
  });

  describe('stored details', () => {
    const detail = (o: Partial<GearDetail>): GearDetail => ({ kind: 'dripper', name: 'V60', values: { brand: 'Hario' }, imageUrl: null,
      imageCopy: null, imageFill: null, createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-02T00:00:00.000Z', ...o });
    const xs = [brew({ dripper: 'V60', grinder: 'ZP6', localDate: '2026-10-20', localTime: '2026-10-20T08:00' })];
    it('ignores stored rows with no brews', () => {
      const ts = trophyCase(xs, none, T, {}, [detail({ name: 'Old Name' })]);
      expect(ts.map((t) => t.key)).toEqual(['grinder-zp6', 'dripper-v60']);
      expect(ts.every((t) => Object.keys(t.values).length === 0 && t.image === null)).toBe(true);
    });
    it('attaches values and image by kind + name', () => {
      const ts = trophyCase(xs, none, T, {}, [detail({ imageUrl: 'https://x/a.png', imageCopy: '/img/gear/a.webp', imageFill: '#112233' }),
        detail({ name: 'v60' }), detail({ kind: 'grinder' })]);
      const v60 = ts.find((t) => t.key === 'dripper-v60')!;
      expect(v60).toMatchObject({ values: { brand: 'Hario' }, imageUrl: 'https://x/a.png', image: { src: '/img/gear/a.webp', fill: '#112233' },
        added: '2026-10-20T14:00:00.000Z', updatedAt: '2026-10-02T00:00:00.000Z' });
      expect(ts.find((t) => t.key === 'grinder-zp6')).toMatchObject({ values: {}, image: null, added: '2026-10-20T14:00:00.000Z', updatedAt: null });
    });
  });
});

describe('espresso tools', () => {
  const shot = (o: Partial<BrewFact> = {}) => brew({ dripper: 'Linea', brewerType: 'espresso', tools: { basket: ['VST 18g'], tamper: ['Pullman'], puckscreen: ['Screen A', 'Screen B'] }, ...o });
  it('one card per ticked basket, tamper and puck screen; both screens count the brew; the machine favors its basket', () => {
    const cards = trophyCase([shot(), shot()], { ...none, tools: new Set(['VST 18g', 'Pullman', 'Screen A', 'Screen B']), espressoTools: new Set(['VST 18g', 'Pullman', 'Screen A', 'Screen B']) }, T);
    expect(cards.map((c) => c.key)).toEqual(['dripper-linea', 'basket-vst-18g', 'tamper-pullman', 'puckscreen-screen-a', 'puckscreen-screen-b']);
    expect(cards.find((c) => c.key === 'puckscreen-screen-b')).toMatchObject({ brews: 2, tool: true, favorite: { name: 'Linea', brews: 2 } });
    expect(cards.find((c) => c.key === 'dripper-linea')!.favorite).toEqual({ name: 'VST 18g', brews: 2 });
    expect(cards.find((c) => c.key === 'dripper-linea')!.favoriteKind).toBe('basket');
    expect(cards.find((c) => c.key === 'basket-vst-18g')!.favoriteKind).toBe('dripper');
  });
  it('a machine with no basket brews falls back to its filter', () => {
    const c = trophyCase([brew({ dripper: 'Batch', brewerType: 'batch', filter: 'Cone' })], none, T).find((t) => t.key === 'dripper-batch')!;
    expect(c.favorite).toEqual({ name: 'Cone', brews: 1 });
    expect(c.favoriteKind).toBe('filter');
  });
  it('kindOptions: every tool kind for an espresso-used name, else filter/accessory; none for non-tools', () => {
    const a = { ...none, tools: new Set(['VST 18g', 'Abaca']), espressoTools: new Set(['VST 18g']) };
    const cards = trophyCase([shot(), brew({ dripper: 'V60', filter: 'Abaca' })], a, T);
    expect(cards.find((c) => c.key === 'basket-vst-18g')!.kindOptions).toEqual(['basket', 'portafilter', 'tamper', 'puckscreen', 'filter', 'burrs', 'accessory']);
    expect(cards.find((c) => c.key === 'filter-abaca')!.kindOptions).toEqual(['filter', 'burrs', 'accessory']);
    expect(cards.find((c) => c.key === 'dripper-v60')!.kindOptions).toEqual([]);
  });
  it('kindOptions keeps the card own kind: a saved espresso kind, or a brew on an espresso brewer, offers every tool kind', () => {
    const tools = new Set(['Orphan basket', 'Soup spoon']);
    const cards = trophyCase([shot({ tools: { basket: ['Orphan basket'] } }), brew({ dripper: 'Pot', brewerType: 'soup', tools: { accessory: ['Soup spoon'] } })], { ...none, tools }, T);
    expect(cards.find((c) => c.key === 'basket-orphan-basket')!.kindOptions).toContain('basket');
    expect(cards.find((c) => c.key === 'accessory-soup-spoon')!.kindOptions).toContain('puckscreen');
  });
  it('a machine card carries its brew type and its gear panel specs come from machine fields', () => {
    const cards = trophyCase([shot()], none, T, {}, [{ kind: 'dripper', name: 'Linea', values: { heating: 'Dual boiler' }, imageUrl: null, imageCopy: null, imageFill: null, createdAt: '', updatedAt: '' }]);
    expect(cards.find((c) => c.key === 'dripper-linea')!.brewType).toBe('espresso');
    expect(cards.find((c) => c.key === 'basket-vst-18g')!.brewType).toBeNull();
    expect(gearPanel(cards)![0].specs).toEqual([['Heating', 'Dual boiler']]);
  });
  it('no stats link for an espresso tool', () => {
    const cards = trophyCase([shot()], none, T);
    const links = statsLinks(cards, { grinders: [], machines: [{ slug: 'linea', name: 'Linea' }], soupbrewers: [], baskets: [] } as never);
    expect(links['dripper-linea']).toBe('/stats?machine=linea');
    expect(links['basket-vst-18g']).toBeUndefined(); // the lab has no such basket
    expect(gearPanel(cards)!.map((c) => c.kind)).toEqual(['dripper']);
  });
  it('stats links: a basket links by the lab slug; tamper and puck screen have none', () => {
    const cards = trophyCase([shot()], none, T);
    const lab = { grinders: [], machines: [{ slug: 'linea', name: 'Linea' }], soupbrewers: [], baskets: [{ slug: 'vst-18g', name: 'VST 18g' }] } as never;
    const links = statsLinks(cards, lab);
    expect(links['basket-vst-18g']).toBe('/stats?basket=vst-18g');
    for (const c of cards.filter((c) => c.kind === 'tamper' || c.kind === 'puckscreen')) expect(links[c.key]).toBeUndefined();
  });
  it('stats links: a machine whose card slug collides with a dripper links by the lab slug, found by name', () => {
    const cards = trophyCase([shot(), brew({ dripper: 'LINEA', brewerType: 'pourover', localDate: ago(2) })], none, T);
    const machine = cards.find((c) => c.name === 'Linea')!;
    expect(machine.key).toBe('dripper-linea-2'); // slugged together with the dripper LINEA here
    const links = statsLinks(cards, { grinders: [], machines: [{ slug: 'linea', name: 'Linea' }], soupbrewers: [], baskets: [] } as never);
    expect(links[machine.key]).toBe('/stats?machine=linea');
    expect(links['dripper-linea']).toBe('/stats?brewer=LINEA');
  });
  it('archive: a method-listed tool lands under its guessed kind on the retired shelf; guessed clears with a saved kind', () => {
    const db = createDb(':memory:');
    db.prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, preparation_tools, bc_archived, imported_at) VALUES ('m1', 'Linea', 'ESPRESSO', '', 1, '2026-10-09')`).run();
    db.prepare(`INSERT INTO beanconqueror_method_tools (uuid, method_id, name, archived) VALUES ('t1', 'm1', 'VST 18g basket', 1)`).run();
    const a = gearArchive(db);
    expect(a.basket.has('VST 18g basket')).toBe(true);
    expect(a.guessed!.has('VST 18g basket')).toBe(true);
    expect(a.espressoTools!.has('VST 18g basket')).toBe(true);
    const t = trophyCase([brew({ dripper: 'Linea', brewerType: 'espresso', tools: { basket: ['VST 18g basket'] }, localDate: ago(1) })], a, T).find((c) => c.kind === 'basket')!;
    expect(t).toMatchObject({ archived: true, retired: true, guessed: true, tool: true });
    db.prepare(`INSERT INTO tool_kinds (name, kind, updated_at) VALUES ('VST 18g basket', 'basket', '2026-10-09')`).run();
    expect(gearArchive(db).guessed!.has('VST 18g basket')).toBe(false);
  });
});

describe('gearArchive with a listed burr (#189)', () => {
  it('a listed burr does not rename the dripper or add a filter', () => {
    const db = createDb(':memory:');
    db.exec(`INSERT INTO beanconqueror_methods (id, name, preparation_style, preparation_tools, bc_archived, imported_at) VALUES ('mb', 'V60 - House paper', 'POUR OVER', 'House paper, Burr set A', 1, 'x');
      INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('p', 'mb', 'House paper'), ('br', 'mb', 'Burr set A')`);
    db.exec('UPDATE beanconqueror_method_tools SET archived = 1');
    const a = gearArchive(db);
    expect([...a.dripper]).toEqual(['V60']);
    expect([...a.filter]).toEqual(['House paper']);
  });
});

describe('burr set cards (#189)', () => {
  const g = (sets: string[], history: { burrs: string | null; from: string | null }[] = [], ticked: string[] = []) => ({ sets, history, ticked });
  const det = (kind: string, name: string, values: Record<string, string | number>, imageUrl: string | null = null): GearDetail =>
    ({ kind: kind as GearDetail['kind'], name, values, imageUrl, imageCopy: null, imageFill: null, createdAt: '2026-05-01T00:00:00.000Z', updatedAt: '2026-05-02T00:00:00.000Z' });
  const arch = (o: Partial<GearArchive>): GearArchive => ({ ...none, ...o });

  it('counts ticked and default brews; the favorite is its most used grinder', () => {
    const xs = [
      ...[1, 2].map(() => brew({ grinder: 'Mill A', burrs: ['Set A'], tools: { burrs: ['Set A'] } })),
      ...[1, 2, 3].map(() => brew({ grinder: 'Mill B', burrs: ['Set A'] }))
    ];
    const c = trophyCase(xs, none, T).find((t) => t.kind === 'burrs')!;
    expect(c).toMatchObject({ name: 'Set A', key: 'burrs-set-a', brews: 5, favorite: { name: 'Mill B', brews: 3 }, favoriteKind: 'grinder' });
  });
  it('two sets on one brew both count it', () => {
    const cards = trophyCase([brew({ burrs: ['Set A', 'Set B'] })], none, T);
    expect(cards.map((c) => [c.name, c.brews])).toEqual([['Set A', 1], ['Set B', 1]]);
  });
  it('an unused set gets a card only when asked for', () => {
    const a = arch({ grinderBurrs: new Map([['Mill B', g(['Set A'])], ['Mill A', g(['Set A'])]]) });
    expect(trophyCase([], a, T)).toEqual([]);
    const [c] = trophyCase([], a, T, { unused: ['Set A'] });
    expect(c).toMatchObject({ kind: 'burrs', brews: 0, rating: null, best: null, favorite: null, favoriteKind: null, firstUsed: null,
      lastUsed: null, added: null, retired: false, tool: false, removable: true, usedOn: ['Mill A', 'Mill B'] });
    expect(c.kindOptions).toEqual([]);
    expect(statsLinks([c], { grinders: [], burrs: [], machines: [], soupbrewers: [], baskets: [] } as never)).toEqual({});
    expect(gearPanel([c])).toBeNull();
  });
  it('an unused set: added from BQ, else its details row; retired when archived or no longer owned', () => {
    const one = (a: GearArchive, d: GearDetail[] = []) => trophyCase([], a, T, { unused: ['Set A'] }, d)[0];
    expect(one(none, [det('burrs', 'Set A', { brand: 'Acme' })]).added).toBe('2026-05-01T00:00:00.000Z');
    const bq = arch({ added: new Map([['burrs\0Set A', '2026-01-02T10:00']]), tools: new Set(['Set A']), burrs: new Set(['Set A']) });
    const c = one(bq, [det('burrs', 'Set A', { brand: 'Acme' })]);
    expect(c.added!.startsWith('2026-01-0')).toBe(true);
    expect(c).toMatchObject({ retired: true, tool: true, removable: false, kindOptions: ['filter', 'burrs', 'accessory'] });
    expect(one(arch({ disowned: new Set(['tool\0Set A']) })).retired).toBe(true);
  });
  it('a set with brews only outside the period has no card, unless unused', () => {
    const xs = [brew({ burrs: ['Set A'], localDate: ago(200), localTime: `${ago(200)}T08:00` })];
    const period = { start: ago(10), end: T };
    expect(trophyCase(xs, none, T, { period })).toEqual([]);
    expect(trophyCase(xs, none, T, { period, unused: ['Set A'] })[0]).toMatchObject({ brews: 0, firstUsed: ago(200), retired: true });
  });
  it('with no burrs row, shows another tool kind\'s image and only the fields a burr set has', () => {
    const c = trophyCase([brew({ burrs: ['Set A'] })], none, T, {}, [det('filter', 'Set A', { brand: 'Acme', material: 'Paper' }, 'https://x.test/a.png')])[0];
    expect(c).toMatchObject({ imageUrl: 'https://x.test/a.png', values: { brand: 'Acme' }, ownValues: { brand: 'Acme' }, image: { src: 'https://x.test/a.png' } });
  });
  it('a grinder shows today\'s default set in its burr fields, all four, and keeps its own in ownValues', () => {
    const history = [{ burrs: 'Set A', from: null }, { burrs: 'Set B', from: ago(1) }];
    const a = arch({ grinderBurrs: new Map([['Mill', g(['Set A', 'Set B'], history)]]) });
    const own = { brand: 'Acme', burrName: 'Stock', burrSize: 64, burrType: 'Flat' };
    const c = trophyCase([brew({ grinder: 'Mill' })], a, T, {}, [det('grinder', 'Mill', own), det('burrs', 'Set B', { burrName: 'B name', burrCoating: 'DLC', cost: 9 })])
      .find((t) => t.kind === 'grinder')!;
    expect(c.values).toEqual({ brand: 'Acme', burrCoating: 'DLC' }); // no Burr name: "Burrs" says it
    expect(c.ownValues).toEqual(own);
    expect(c.burrs).toEqual({ name: 'Set B', key: 'burrs-set-b' });
    expect(c).toMatchObject({ removable: false, usedOn: [] });
  });
});

describe('gearArchive burr set names (#189)', () => {
  it('lists every burr set, typed in or only on a grinder', () => {
    const db = createDb(':memory:');
    db.exec(`INSERT INTO tool_kinds (name, kind, updated_at) VALUES ('Typed set', 'burrs', 'x');
      INSERT INTO grinder_burr_sets (grinder, burrs) VALUES ('Mill', 'Held set')`);
    expect(gearArchive(db).burrSetNames).toEqual(['Typed set', 'Held set']);
  });
});
