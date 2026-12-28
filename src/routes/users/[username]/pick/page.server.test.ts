import { describe, it, expect } from 'vitest';
import { getDb } from '#lib/server/db.ts';
import { createCoffee } from '#lib/server/coffees.ts';
import { setCostHiding } from '#lib/server/costHiding.ts';
import { setOwned } from '#lib/server/gearDetails.ts';
import { setUserKv } from '#lib/server/userKv.ts';
import { load } from './+page.server';

const run = () => load({ params: { username: 'x' }, locals: { canEdit: false }, url: new URL('http://x/') } as never) as unknown as
  { pick: { coffees: { info: { costPerGram: number | null } }[] }; hideCosts: boolean };

describe('pick load with backlog costs hidden', () => {
  it('cards carry no cost/g while hidden, and off brings it back', () => {
    createCoffee(getDb(), { roaster: 'R', coffee_name: 'Costly', origin: null, roast_level: null, processing: null, amount_g: 250,
      cost: 25, roast_date: null, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null } as never);
    setCostHiding(getDb(), { all: true, backlog: true, stats: false });
    const hidden = run();
    expect(hidden.hideCosts).toBe(true);
    expect(hidden.pick.coffees.length).toBeGreaterThan(0);
    expect(hidden.pick.coffees.every((c) => c.info.costPerGram === null)).toBe(true);
    setCostHiding(getDb(), { all: false, backlog: true, stats: false });
    expect(run().pick.coffees.some((c) => c.info.costPerGram === 0.1)).toBe(true);
  });
});

describe('pick load, brewers', () => {
  const go = (canEdit: boolean, visible: string[], qs = '') =>
    load({ params: { username: 'x' }, locals: { canEdit, target: { visible: new Set(visible) } }, url: new URL(`http://x/${qs}`) } as never) as any;
  getDb().exec(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('m1', 'Zebrewer - Paper', 'POUR OVER', 'x');
    INSERT INTO beanconqueror_brews (bc_created_at, preparation_id, ground_coffee_g, imported_at) VALUES ('2026-01-01T08:00:00.000Z', 'm1', 15, 'x');`);
  setUserKv(getDb(), 'admin', 'pick.brewer.rules.last', { v: 1, archived: true });
  setUserKv(getDb(), 'admin', 'pick.brewer.profiles', { Lever: { v: 1, mode: 'type', typesOff: ['drippers'] } });
  setUserKv(getDb(), 'admin', 'pick.brewer.today', { out: [1] });
  setUserKv(getDb(), 'admin', 'pick.brewer.profile.selected', 'Lever');

  it('sends nothing about brewers when the viewer cannot open Gear', () => {
    const d = go(false, ['pick']);
    expect(d.pick.brewer).toEqual({ items: [], hidden: true, gone: null, rulesLast: null, profiles: null, todayState: null, selectedProfile: null });
    expect(JSON.stringify(d)).not.toContain('Zebrewer');
  });
  it('a link naming a brewer no longer owned gets that one, apart from items', () => {
    const link = '?pick=brewer&b=dripper-zebrewer';
    expect(go(false, ['pick', 'gear'], link).pick.brewer.gone).toBeNull(); // still owned
    setOwned(getDb(), 'dripper', 'Zebrewer', false);
    const d = go(false, ['pick', 'gear'], link).pick.brewer;
    expect(d.items).toEqual([]);
    expect(d.gone).toMatchObject({ name: 'Zebrewer', key: 'dripper-zebrewer', gone: true, brews: 1 });
    expect(go(false, ['pick', 'gear'], '?pick=brewer&b=dripper-other').pick.brewer.gone).toBeNull();
    expect(go(false, ['pick', 'gear']).pick.brewer.gone).toBeNull();
    const hidden = go(false, ['pick'], link);
    expect(hidden.pick.brewer.gone).toBeNull();
    expect(JSON.stringify(hidden)).not.toContain('Zebrewer');
    setOwned(getDb(), 'dripper', 'Zebrewer', true);
  });
  it('a visitor who can open Gear gets the brewers but nothing stored', () => {
    const d = go(false, ['pick', 'gear']);
    expect(d.pick.brewer).toMatchObject({ hidden: false, rulesLast: null, profiles: null, todayState: null, selectedProfile: null });
    expect(d.pick.brewer.items.map((b: { name: string }) => b.name)).toEqual(['Zebrewer']);
  });
  it('the owner gets the brewers and the stored values as they are', () => {
    const d = go(true, ['pick', 'gear']);
    expect(d.pick.brewer).toMatchObject({ hidden: false, rulesLast: { v: 1, archived: true }, todayState: { out: [1] }, selectedProfile: 'Lever' });
    expect(d.pick.brewer.items).toHaveLength(1);
  });
  it('reads a shared profile from the brewer profiles only with pick=brewer', () => {
    expect(go(false, ['pick', 'gear'], '?pick=BREWER&profile=lever').pick.shared).toMatchObject({ name: 'Lever', rules: { mode: 'type', typesOff: ['drippers'] } });
    expect(go(false, ['pick', 'gear'], '?profile=Lever').pick.shared).toEqual({ name: 'Lever', missing: true });
  });
  it('sends no brewer profile when the viewer cannot open Gear; coffee profiles are as before', () => {
    setUserKv(getDb(), 'admin', 'pick.brewer.profiles', { Lever: { v: 1, mode: 'type', valuesOff: { material: ['zebrawood'] }, specific: [424242] } });
    setUserKv(getDb(), 'admin', 'pick.profiles', { Morning: { v: 1, sort: 'name' } });
    const d = go(false, ['pick'], '?pick=brewer&profile=Lever');
    expect(d.pick.shared).toBeNull();
    for (const secret of ['zebrawood', '424242', 'Lever']) expect(JSON.stringify(d)).not.toContain(secret);
    expect(go(false, ['pick'], '?profile=Morning').pick.shared).toMatchObject({ name: 'Morning', rules: { sort: 'name' } });
  });
});
