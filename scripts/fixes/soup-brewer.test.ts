import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/lib/server/db.ts';
import { soupBrewer } from './2026-12-01-soup-brewer.ts';

function seed(method: string | null) {
  const db = createDb(':memory:');
  if (method) db.prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('m1', ?, 'ESPRESSO', 'x')`).run(method);
  return db;
}
const cards = (db: ReturnType<typeof seed>) => db.prepare(`SELECT kind, name, fields FROM gear_details ORDER BY name`).all();
const card = (db: ReturnType<typeof seed>) => JSON.parse((cards(db)[0] as { fields: string }).fields);
const insertCard = (db: ReturnType<typeof seed>, fields: string) =>
  db.prepare(`INSERT INTO main.gear_details (kind, name, fields, created_at, updated_at) VALUES ('dripper', 'OXO Rapid Brewer', ?, 'x', 'x')`).run(fields);

describe('soup-brewer', () => {
  it('sets Soup on the card (created or existing, other fields kept) and a rerun changes nothing', () => {
    const db = seed('OXO Rapid Brewer');
    expect(soupBrewer(db)).toEqual(['OXO Rapid Brewer: brew type Soup']);
    expect(cards(db)).toEqual([{ kind: 'dripper', name: 'OXO Rapid Brewer', fields: '{"brewType":"Soup"}' }]);
    expect(soupBrewer(db)).toEqual([]);
    const db2 = seed('OXO Rapid Brewer');
    insertCard(db2, '{"material":"plastic"}');
    soupBrewer(db2);
    expect(card(db2)).toEqual({ material: 'plastic', brewType: 'Soup' });
  });

  it('never overwrites an explicit brew type', () => {
    const db = seed('OXO Rapid Brewer');
    insertCard(db, '{"brewType":"Espresso"}');
    expect(soupBrewer(db)).toEqual([]);
    expect(card(db)).toEqual({ brewType: 'Espresso' });
  });

  it('leaves a DB without such a brewer untouched', () => {
    const db = seed('V60');
    expect(soupBrewer(db)).toEqual([]);
    expect(cards(db)).toEqual([]);
    expect(soupBrewer(seed(null))).toEqual([]);
  });
});
