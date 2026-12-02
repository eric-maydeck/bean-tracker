import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/lib/server/db.ts';
import { setBrewerType } from '../../src/lib/server/brewGear.ts';
import { loadFacts } from '../../src/lib/server/insights/facts.ts';
import { soupBrewer } from './2026-12-01-soup-brewer.ts';

function seed(method: string | null) {
  const db = createDb(':memory:');
  if (method) db.prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('m1', ?, 'ESPRESSO', 'x')`).run(method);
  if (method) db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bc_uuid, preparation_id, imported_at) VALUES ('2026-02-01T00:00:00Z', 'u1', 'm1', 'x')`).run();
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

  it('finds the brewer per brew (ticked tools included), loadFacts shows soup, and stale readings are deleted', () => {
    const db = seed('OXO Rapid Brewer');
    db.prepare(`INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('t1', 'm1', 'Paper filter'), ('t2', 'm1', 'Steel mesh')`).run();
    db.prepare(`INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES ('u1', 't1')`).run();
    db.prepare(`INSERT INTO brew_pour_readings (bc_uuid, detector_version, flow_uploaded_at, pattern, pour_count, bloom_count, swirl_count, low_confidence, immersion, reading, read_at) VALUES ('u1', 1, 'x', '', 0, 0, 0, 0, 0, '{}', 'x')`).run();
    expect(loadFacts(db).brews.map((b) => b.brewerType)).toEqual(['espresso']);
    expect(soupBrewer(db)).toEqual(['OXO Rapid Brewer: brew type Soup']);
    expect(loadFacts(db).brews.map((b) => b.brewerType)).toEqual(['soup']);
    expect(db.prepare(`SELECT COUNT(*) n FROM brew_pour_readings`).get()).toEqual({ n: 0 });
  });
});
