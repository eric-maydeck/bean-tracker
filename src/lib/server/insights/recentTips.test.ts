import { describe, it, expect } from 'vitest';
import { brewGroup } from '#lib/insightsUrl.ts';
import { recent } from './overview';
import { bagTip, brewTip, cutNote, recentExtra } from './recentTips';
import { getRatingSettings, saveRatingSettings } from '#lib/server/coffeeRating.ts';
import { loadFacts } from './facts';
import { createDb } from '#lib/server/db.ts';
import { createCoffee } from '#lib/server/coffees.ts';
import type { BagFact, BrewFact } from './facts';

const brew = (o: Partial<BrewFact>): BrewFact => ({
  id: 0, coffeeId: 1, localTime: '', localDate: '2026-09-15', backfilled: false, dose: null, rating: null, roaster: null, origin: null,
  processGroup: 'Washed', roastLevel: null, roastShown: null, roastDegrees: null, decaf: false, brewer: null, brewerType: 'pourover', waterG: null, ratio: null, grind: null, dripper: null, filter: null, water: null, waterProfile: null,
  restDays: null, costPerBrew: null, brewTimeSeconds: null, bloomSeconds: null, grinder: null, hasNote: false, brewIndex: 0, tempC: null, ...o, group: o.group ?? brewGroup(o.brewerType ?? 'pourover')
});
const bag = (o: Partial<BagFact>): BagFact => ({
  id: 1, status: 'open', purchaseDate: null, cost: null, amountG: null, roaster: 'Onyx', name: 'Kenya', slug: 'kenya', processing: null,
  origin: null, processGroup: 'Washed', roastLevel: null, roastShown: null, roastDegrees: null, decaf: false, firstBrew: null, lastBrew: null, bagRating: null, subscriptionId: null, ...o
});
const flat = (t: { groups?: { rows: string[][] }[] }) => (t.groups ?? []).flatMap((g) => g.rows);
const rows = (t: { groups?: { rows: string[][] }[] }) => Object.fromEntries(flat(t).map(([l, v]) => [l, v]));

describe('recentExtra', () => {
  it("lists a bag's identical portion notes once, and counts brews across portions", () => {
    const db = createDb(':memory:');
    const { id } = createCoffee(db, {
      roaster: 'Sey', coffee_name: 'Kiambu', origin: null, roast_level: null, processing: null, amount_g: 250, cost: null,
      roast_date: null, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null
    });
    for (const bean of ['p1', 'p2']) {
      db.prepare(`INSERT INTO beanconqueror_beans (id, name, notes, imported_at, coffee_id) VALUES (?, 'x', 'stone fruit', 'x', ?)`).run(bean, id);
      db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, imported_at) VALUES (?, ?, 'x')`).run(`2026-09-0${bean[1]}T08:00:00.000Z`, bean);
    }
    expect(recentExtra(db, [], [id], true).bags.get(id)!.notes).toBe('stone fruit');
    expect(loadFacts(db).brews.map((b) => b.brewIndex)).toEqual([1, 2]);
  });
});

describe("a coffee's comment and rating in the finished-coffee tip (#335)", () => {
  it('notes is the winning comment, and absent for a viewer who may not see comments', () => {
    const db = createDb(':memory:');
    const { id } = createCoffee(db, {
      roaster: 'Sey', coffee_name: 'Kiambu', origin: null, roast_level: null, processing: null, amount_g: 250, cost: null,
      roast_date: null, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null
    });
    db.prepare(`INSERT INTO beanconqueror_beans (id, name, notes, imported_at, coffee_id) VALUES ('b', 'x', 'from bq', 'x', ?)`).run(id);
    db.prepare(`UPDATE coffees SET rating_comment = 'from site' WHERE id = ?`).run(id);
    const notes = (comments: boolean) => recentExtra(db, [], [id], comments).bags.get(id)!.notes;
    expect([notes(true), notes(false)]).toEqual(['from bq', undefined]);
    saveRatingSettings(db, { ...getRatingSettings(db), siteOn: true });
    expect([notes(true), notes(false)]).toEqual(['from site', undefined]);
  });

  it('shows a real 0', () => {
    expect(rows(bagTip(bag({ bagRating: 0 }), {}, undefined))['Coffee rating']).toBe('0.0');
    expect(rows(bagTip(bag({}), {}, undefined))['Coffee rating']).toBeUndefined();
  });
});

describe('brewTip burrs (#189)', () => {
  const gear = (o: Partial<BrewFact>) => flat(brewTip(brew(o), 'Kenya', undefined, {}, undefined)).map(([l, v]) => `${l}: ${v}`);
  it('adds Burrs right after Grinder, only on a grinder split by set', () => {
    expect(gear({ grinder: 'Mill', grindOn: 'Mill, Beta', burrs: ['Beta'], grind: '5' })).toEqual(['Grinder: Mill', 'Burrs: Beta', 'Grind setting: 5']);
    expect(gear({ grinder: 'Mill', grindOn: 'Mill', burrs: [], grind: '5' })).toEqual(['Grinder: Mill', 'Grind setting: 5']);
    expect(gear({ grinder: null, grindOn: 'Mill, Beta', burrs: ['Beta'], grind: '5' })).toEqual(['Grind setting: 5']);
  });
});

describe('brewTip on a chosen brew scale (#335)', () => {
  const all = [brew({ id: 1, localTime: '1', rating: 8.6 }), brew({ id: 2, localTime: '2', rating: 8.2, dose: 18 })];
  const tip = (brewMax?: number) => brewTip(all[1], 'Kenya', undefined, { all, brewMax }, undefined);
  const since = (brewMax?: number) => rows(tip(brewMax))['Since previous brew'];

  it('converts the gap, with the decimals of an average on that scale', () => {
    expect([since(5), since(10), since(100)]).toEqual(['\u22120.20', '\u22120.4', '\u22124']);
    // The gap is all that changes, and its ink still follows the stored numbers.
    const off = (brewMax?: number) => flat(tip(brewMax)).filter(([l]) => l !== 'Since previous brew');
    expect(off(100)).toEqual(off());
    expect(flat(tip(5)).find(([l]) => l === 'Since previous brew')![2]).toBe('ink-worse');
  });

  it('is on 10 without one, as the Stats tips call it', () => {
    expect(since()).toBe('\u22120.4');
    expect(rows(recent(all, [bag({})]).brews[0].tip)['Since previous brew']).toBe('\u22120.4');
    // A gap too small to show keeps its sign, as before.
    const close = [brew({ id: 1, localTime: '1', rating: 8 }), brew({ id: 2, localTime: '2', rating: 8.01 })];
    expect(rows(brewTip(close[1], 'Kenya', undefined, { all: close }, undefined))['Since previous brew']).toBe('+0.0');
  });
});

describe('recent tips', () => {
  const all = [
    brew({ id: 1, localTime: '2026-09-01T08:00', localDate: '2026-09-01', rating: 7, brewIndex: 1, restDays: 5 }),
    brew({ id: 2, localTime: '2026-09-02T08:00', localDate: '2026-09-02', rating: 9, brewIndex: 2 }),
    brew({
      id: 3, localTime: '2026-09-03T08:00', localDate: '2026-09-03', rating: 8, brewIndex: 3, restDays: 12, tempC: 91, grinder: 'Fellow Ode', grind: '5.2',
      rpm: 1100, dripper: 'V60', filter: 'Cafec', dose: 18, waterG: 300, ratio: 300 / 18, brewTimeSeconds: 185
    })
  ];
  const b = () => recent(all, [bag({})], 10, { all, extra: () => ({ brews: new Map([[3, { notes: 'x'.repeat(250), recipe: 'Hoffmann (modified)' }]]), bags: new Map() }) }).brews[0];

  it('an unlinked BQ bean names the row and the tip, marked not linked, with its roaster (#265)', () => {
    const lone = [brew({ id: 9, coffeeId: null, bqBean: { name: 'Gichathaini', roaster: 'Sey' }, rating: 8 }), brew({ id: 10, coffeeId: null })];
    const [none, bq] = recent(lone, [bag({})]).brews;
    expect(bq).toMatchObject({ name: 'Gichathaini', roaster: 'Sey', slug: null, unlinked: true });
    expect(bq.tip.title).toBe('Gichathaini');
    expect(rows(bq.tip)).toMatchObject({ 'Coffees page': 'Not linked', Roaster: 'Sey' });
    expect(none).toMatchObject({ name: null, roaster: null });
    expect(none.unlinked).toBeUndefined();
    expect(none.tip.title).toBe('No coffee linked');
    expect(rows(none.tip)['Coffees page']).toBeUndefined();
  });

  it('carries the roaster and every known brew detail with units', () => {
    const r = b();
    expect(r.roaster).toBe('Onyx');
    expect(rows(r.tip)).toMatchObject({
      Roaster: 'Onyx', 'Age off roast': '12 days', 'Water temp': '91°C', Grinder: 'Fellow Ode', 'Grind setting': '5.2', 'Grinder RPM': '1100', Dripper: 'V60', 'Brew type': 'Pour-over',
      Filter: 'Cafec', 'Coffee dose': '18g', Water: '300g', Ratio: '1:16.7', 'Brew time': '3:05', Brew: '3 of 3', Rank: '2nd best of 3', Recipe: 'Hoffmann (modified)'
    });
  });
  it('an espresso brew shows one Shot row in place of dose, water, ratio', () => {
    const only = [brew({ id: 1, brewerType: 'espresso', dripper: 'Harbor Twin', dose: 18, yieldG: 36.4, ratio: 2.022, brewTimeSeconds: 28, tempC: 93 })];
    const r = rows(recent(only, [bag({})], 10, { all: only }).brews[0].tip);
    expect(r.Shot).toBe('18g → 36.4g (1:2.0) in 28s');
    expect(r['Brew type']).toBe('Espresso');
    expect(r['Machine']).toBe('Harbor Twin');
    expect(r).not.toHaveProperty('Dripper');
    expect(r['Water temp']).toBe('93°C');
    for (const k of ['Coffee dose', 'Water', 'Yield', 'Ratio']) expect(r).not.toHaveProperty(k);
  });
  it('a soup brew calls its brewer a Brewer', () => {
    const only = [brew({ id: 1, brewerType: 'soup', dripper: 'OXO Rapid Brewer' })];
    expect(rows(recent(only, [bag({})], 10, { all: only }).brews[0].tip).Brewer).toBe('OXO Rapid Brewer');
  });
  it('a pour-over brew keeps dose, water and ratio rows', () => {
    const only = [brew({ id: 1, dose: 15, waterG: 240, ratio: 16, yieldG: 200 })];
    const r = rows(recent(only, [bag({})], 10, { all: only }).brews[0].tip);
    expect(r).toMatchObject({ 'Coffee dose': '15g', Water: '240g', Ratio: '1:16.0' });
    expect(r).not.toHaveProperty('Shot');
  });
  it('groups the rows under titles and leaves out an empty group', () => {
    expect(b().tip.groups!.map((g) => g.title)).toEqual(['Coffee', 'Gear', 'Recipe', 'Rating']);
    const only = [brew({ id: 1, rating: 7, brewIndex: 1 })];
    expect(recent(only, [bag({})], 10, { all: only }).brews[0].tip.groups!.map((g) => g.title)).toEqual(['Coffee', 'Rating']);
  });
  it('rating change vs the previous rated brew, signed with an ink class', () => {
    expect(flat(b().tip)).toContainEqual(['Since previous brew', '−1.0', 'ink-worse']);
  });
  it('omits unknowns, and the change for a first brew', () => {
    const only = [brew({ id: 1, rating: 7, brewIndex: 1 })];
    const t = recent(only, [bag({})], 10, { all: only }).brews[0].tip;
    expect(Object.keys(rows(t))).toEqual(['Roaster', 'Brew']);
    expect(t.note).toBeUndefined();
  });
  it('cuts long notes at 200 chars with an ellipsis, collapsing whitespace', () => {
    expect(b().tip.note).toBe(`${'x'.repeat(200)}…`);
    expect(cutNote('a\n b')).toBe('a b');
  });
  it('a finished coffee tip lists Machines for espresso and Brewers for a mix', () => {
    const tip = (types: ('pourover' | 'espresso')[]) => {
      const bs = all.map((x, i) => ({ ...x, dripper: `B${i}`, brewerType: types[i % types.length] }));
      return rows(recent(bs, [bag({ status: 'archive', firstBrew: '2026-09-01', lastBrew: '2026-09-03' })], 10, { all: bs }).bags[0].tip);
    };
    expect(tip(['espresso'])).toHaveProperty('Machines');
    expect(tip(['espresso', 'pourover'])).toHaveProperty('Brewing devices');
  });
  it('a finished coffee tip: totals, cost, ages, best brew, averages, drippers, notes', () => {
    const done = bag({ status: 'archive', firstBrew: '2026-09-01', lastBrew: '2026-09-03', cost: 20, amountG: 250, purchaseDate: '2026-08-27', bagRating: 8.5, origin: 'Kenya', producer: 'Coop' });
    const withDose = all.map((x) => ({ ...x, dose: 15, dripper: 'V60' }));
    const t = recent(withDose, [done], 10, { all: withDose, dialIn: new Set([1]), extra: () => ({ brews: new Map(), bags: new Map([[1, { farm: 'Karimikui', notes: 'good' }]]) }) }).bags[0].tip;
    expect(rows(t)).toMatchObject({
      Roaster: 'Onyx', Origin: 'Kenya', Farm: 'Karimikui', Producer: 'Coop', Brews: '3', Consumed: '45g', Cost: '$20.00', 'Cost per gram': '$0.0800/g',
      'Age at first brew': '5 days', 'Age when finished': '12 days', 'Best brew': '9.0 on 2026-09-02', 'Coffee rating': '8.5', 'Average brew': '8.0',
      'Average once dialed in': '8.5', Drippers: 'V60'
    });
    expect(t.groups!.map((g) => g.title)).toEqual(['Coffee', 'Usage', 'Ratings']);
    expect(t.note).toBe('good');
  });
});
