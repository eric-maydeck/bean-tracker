import { describe, it, expect } from 'vitest';
import { bestBrew, pickBest } from './bestBrew.ts';
import type { BrewFact } from './insights/facts.ts';
import { createDb } from './db';
import { createCoffee } from './coffees';
import { saveGrinderBurrs } from './burrs';

const b = (id: number, rating: number | null, localTime: string) => ({ id, rating, localTime }) as BrewFact;

describe('pickBest', () => {
  it('takes the highest rating, the latest on a tie, and ignores unrated brews', () => {
    expect(pickBest([b(1, 7, '2026-01-01T08:00'), b(2, 9, '2026-01-02T08:00'), b(3, 9, '2026-01-03T08:00'), b(4, 10, '2026-01-04T08:00'), b(5, null, '2026-01-05T08:00')])!.id).toBe(4);
    expect(pickBest([b(1, 9, '2026-01-01T08:00'), b(2, 9, '2026-01-03T08:00'), b(3, 9, '2026-01-02T08:00')])!.id).toBe(2);
    expect(pickBest([b(1, null, 'a'), b(2, 0, 'b')])).toBeNull();
    expect(pickBest([])).toBeNull();
  });
});

describe('bestBrew burr sets (#189)', () => {
  // One coffee, one brew per day on mill `mill`; the best is the last one.
  const load = (mill: string | null, burrs: boolean) => {
    const db = createDb(':memory:');
    const { id } = createCoffee(db, { roaster: 'R', coffee_name: 'N', origin: null, roast_level: null, processing: null, amount_g: 250, cost: null,
      roast_date: null, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null });
    db.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES ('b', 'N', 'x', ?)`).run(id);
    db.exec(`INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('g', 'Mill', 'x')`);
    if (burrs) saveGrinderBurrs(db, 'Mill', { sets: ['Alpha', 'Beta'], history: [{ burrs: 'Alpha', from: null }, { burrs: 'Beta', from: '2026-03-02' }] });
    for (const day of [1, 2])
      db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, mill_id, rating, imported_at) VALUES (?, 'b', ?, ?, 'x')`)
        .run(`2026-03-0${day}T08:00:01.000Z`, mill, 7 + day);
    return { db, id };
  };
  const run = ({ db, id }: ReturnType<typeof load>, gearShown = true) => {
    const best = bestBrew(db, id, 'N', false, (d) => d, { gear: gearShown, notes: true, recipe: true })!;
    const gear = best.tip.groups!.find((g) => g.title === 'Gear')?.rows ?? [];
    return { on: best.on, gear };
  };

  it('names the set on a grinder that has used two, with a Burrs row after Grinder', () => {
    const r = run(load('g', true));
    expect(r.on).toBe('Mill, Beta');
    expect(r.gear.slice(0, 2)).toEqual([['Grinder', 'Mill'], ['Burrs', 'Beta']]);
  });

  it('is the grinder alone with no burr sets, and null with no grinder', () => {
    expect(run(load('g', false))).toEqual({ on: 'Mill', gear: [['Grinder', 'Mill']] });
    expect(run(load(null, false))).toEqual({ on: null, gear: [] });
  });

  it('its tip is on the brew maximum it is given, the stored rating kept (#335)', () => {
    const { db, id } = load('g', false);
    const tip = (brewMax?: number) => bestBrew(db, id, 'N', false, (d) => d, { gear: true, notes: true, recipe: true }, brewMax)!;
    const since = (brewMax?: number) => tip(brewMax).tip.groups!.find((g) => g.title === 'Rating')!.rows.find(([l]) => l === 'Since previous brew')![1];
    expect([since(), since(5), tip(5).rating]).toEqual(['+1.0', '+0.50', 9]);
  });

  it('a best brew with two sets ticked: the grinder alone, and a Burrs row listing both', () => {
    const t = load('g', true);
    t.db.exec(`INSERT INTO beanconqueror_methods (id, name, imported_at) VALUES ('m', 'V60', 'x');
      INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('Alpha', 'm', 'Alpha'), ('Beta', 'm', 'Beta');
      INSERT INTO tool_kinds (name, kind, updated_at) VALUES ('Alpha', 'burrs', 'x'), ('Beta', 'burrs', 'x');
      UPDATE beanconqueror_brews SET bc_uuid = 'u', preparation_id = 'm' WHERE rating = 9;
      INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES ('u', 'Alpha'), ('u', 'Beta')`);
    const r = run(t);
    expect(r.on).toBe('Mill');
    expect(r.gear.slice(0, 2)).toEqual([['Grinder', 'Mill'], ['Burrs', 'Alpha, Beta']]);
  });

  it('with gear hidden there is no `on` and no Gear group', () => {
    expect(run(load('g', true), false)).toEqual({ on: null, gear: [] });
  });
});
