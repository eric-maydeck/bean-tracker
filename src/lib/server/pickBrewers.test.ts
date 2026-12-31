import { describe, it, expect } from 'vitest';
import { createDb } from './db';
import { pickBrewers } from './pickBrewers';
import { setBrewerType } from './brewGear';
import { saveGearDetails, setOwned } from './gearDetails';
import { customId } from '#lib/pick/custom.ts';

const db = () => {
  const d = createDb(':memory:');
  d.exec(`INSERT INTO beanconqueror_methods (id, name, preparation_style, bc_archived, imported_at) VALUES
    ('m1', 'V60 - Abaca', 'POUR OVER', 0, 'x'), ('m2', 'Old Orea - Fast', 'POUR OVER', 1, 'x'), ('m3', 'Robot', 'POUR OVER', 0, 'x');`);
  const brew = d.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, preparation_id, rating, ground_coffee_g, imported_at) VALUES (?, ?, 8, 15, 'x')`);
  brew.run('2020-01-01T08:00:00.000Z', 'm1'); // far over 90 days ago
  brew.run('2025-06-01T08:00:01.000Z', 'm2');
  brew.run('2025-06-01T08:00:02.000Z', 'm3');
  setBrewerType(d, 'Robot', 'espresso');
  saveGearDetails(d, { kind: 'dripper', name: 'V60', values: { brand: 'Hario', shape: 'Conical', material: 'Plastic', flow: 'Open', size: '02', cost: 42 }, imageUrl: null });
  saveGearDetails(d, { kind: 'dripper', name: 'Robot', values: { machineStyle: 'Manual lever', heating: 'Single boiler', groupSize: 58 }, imageUrl: null });
  return d;
};

describe('pickBrewers', () => {
  const items = () => pickBrewers(db());
  const one = (name: string) => items().find((b) => b.name === name)!;

  it('has one item per dripper card, no filters or grinders', () => {
    expect(items().map((b) => b.name).sort()).toEqual(['Old Orea', 'Robot', 'V60']);
  });
  it('carries the gear card', () => {
    expect(one('V60')).toEqual({
      id: customId('V60'), name: 'V60', key: 'dripper-v60', sub: 'Hario', brand: 'Hario', image: null, fill: null, section: 'drippers', typeLabel: 'Pour-over',
      // its only brew is a dial-in, so no rating (scored as the gear page: once dialed)
      archived: false, brews: 1, lastUsed: '2020-01-01', groups: { shape: 'Conical', material: 'Plastic', flow: 'Open', brewType: 'Pour-over' },
      info: { size: '02', heating: null, groupSize: null, rating: null, favorite: { label: 'Favorite filter', name: 'Abaca' } }
    });
  });
  it('archived follows BQ; a neglected brewer is not archived', () => {
    expect(one('Old Orea').archived).toBe(true);
    expect(one('V60').archived).toBe(false);
  });
  it('a Brew type override moves the card to its section', () => {
    expect(one('Robot')).toMatchObject({ section: 'machines', typeLabel: 'Espresso', groups: { machineStyle: 'Manual lever' }, info: { heating: 'Single boiler', groupSize: '58mm' } });
  });
  it('leaves out a brewer no longer owned, archived in BQ or not', () => {
    const d = db();
    setOwned(d, 'dripper', 'V60', false);
    setOwned(d, 'dripper', 'Old Orea', false);
    expect(pickBrewers(d).map((b) => b.name)).toEqual(['Robot']);
  });
  it('carries no cost', () => {
    expect(JSON.stringify(items())).not.toContain('"cost"');
  });
});
