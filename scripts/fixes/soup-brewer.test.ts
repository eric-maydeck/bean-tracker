import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/lib/server/db.ts';
import { setBrewerType } from '../../src/lib/server/brewGear.ts';
import { soupBrewer } from './2026-12-01-soup-brewer.ts';

function seed(method: string | null) {
  const db = createDb(':memory:');
  if (method) db.prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('m1', ?, 'ESPRESSO', 'x')`).run(method);
  return db;
}
const types = (db: ReturnType<typeof seed>) => db.prepare(`SELECT name, type FROM brewer_types ORDER BY name`).all();
const cards = (db: ReturnType<typeof seed>) => db.prepare(`SELECT COUNT(*) n FROM gear_details`).get();

describe('soup-brewer', () => {
  it('writes brewer_types for the OXO brewer (no gear card) and a rerun changes nothing', () => {
    const db = seed('OXO Rapid Brewer');
    expect(soupBrewer(db)).toEqual(['OXO Rapid Brewer: brew type Soup']);
    expect(types(db)).toEqual([{ name: 'OXO Rapid Brewer', type: 'soup' }]);
    expect(cards(db)).toEqual({ n: 0 });
    expect(soupBrewer(db)).toEqual([]);
  });

  it('never overwrites an existing brew type', () => {
    const db = seed('OXO Rapid Brewer');
    setBrewerType(db, 'OXO Rapid Brewer', 'espresso');
    expect(soupBrewer(db)).toEqual([]);
    expect(types(db)).toEqual([{ name: 'OXO Rapid Brewer', type: 'espresso' }]);
  });

  it('leaves a DB without such a brewer untouched', () => {
    const db = seed('V60');
    expect(soupBrewer(db)).toEqual([]);
    expect(types(db)).toEqual([]);
    expect(soupBrewer(seed(null))).toEqual([]);
  });
});
