import { describe, it, expect } from 'vitest';
import { createDb } from '#lib/server/db.ts';
import type { GrinderBurrs } from '#lib/burrHistory.ts';
import { loadFacts } from './insights/facts.ts';
import { brewBurrs, dropBurrSet, loadGrinderBurrs, parseGrinderBurrs, removeBurrSet, saveGrinderBurrs } from './burrs';
import { getGearDetails, loadDisowned, saveGearDetails, setOwned } from './gearDetails';

const g: GrinderBurrs = { sets: ['A', 'B'], history: [{ burrs: 'A', from: null }, { burrs: 'B', from: '2026-03-10' }] };
const version = (db: ReturnType<typeof createDb>) => (db.prepare(`SELECT n FROM main.facts_version`).get() as { n: number }).n;
const savedAt = (db: ReturnType<typeof createDb>) =>
  db.prepare(`SELECT from_date, saved_at FROM grinder_burr_defaults ORDER BY from_date`).all().map((r) => [r.from_date, r.saved_at]);

// One brew per tick list, on grinder ' G ' (raw name, spaces kept).
function tick(db: ReturnType<typeof createDb>, ...brews: string[][]) {
  db.exec(`INSERT INTO beanconqueror_methods (id, name, imported_at) VALUES ('m', 'Machine', 'x');
    INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('g', ' G ', 'x')`);
  brews.forEach((names, i) => {
    db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, mill_id, bc_uuid, imported_at) VALUES ('x', 'g', ?, 'x')`).run(`b${i}`);
    for (const n of names) {
      db.prepare(`INSERT OR IGNORE INTO beanconqueror_method_tools (uuid, method_id, name) VALUES (?, 'm', ?)`).run(n, n);
      db.prepare(`INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES (?, ?)`).run(`b${i}`, n);
    }
  });
}

describe('brewBurrs', () => {
  const map = new Map([['G', g]]);
  it('takes the ticks, else the default on the day, else stock', () => {
    expect(brewBurrs(['X'], 'G', '2020-01-01', map)).toEqual(['X']);
    expect(brewBurrs(['X', 'Y'], 'G', '2026-03-10', map)).toEqual(['X', 'Y']);
    expect(brewBurrs([], 'G', '2026-03-10', map)).toEqual(['B']);
    expect(brewBurrs([], 'Other', '2026-03-10', map)).toEqual([]);
    expect(brewBurrs([], null, '2026-03-10', map)).toEqual([]);
  });
});

describe('grinder burr storage', () => {
  it('save then load round-trips, replacing only that grinder', () => {
    const db = createDb(':memory:');
    const other: GrinderBurrs = { sets: ['Z', 'C'], history: [] };
    saveGrinderBurrs(db, 'Other', other);
    saveGrinderBurrs(db, ' G ', g);
    expect(loadGrinderBurrs(db)).toEqual(new Map([['Other', { ...other, ticked: [] }], [' G ', { ...g, ticked: [] }]]));
    saveGrinderBurrs(db, ' G ', { sets: [], history: [] });
    expect([...loadGrinderBurrs(db).keys()]).toEqual(['Other']);
  });

  it('bumps facts_version only on a change, and keeps saved_at of unchanged entries', () => {
    const db = createDb(':memory:');
    const before = version(db);
    saveGrinderBurrs(db, 'G', g, new Date('2026-04-01T00:00:00Z'));
    const after = version(db);
    expect(after).toBeGreaterThan(before);
    saveGrinderBurrs(db, 'G', g, new Date('2026-05-01T00:00:00Z'));
    expect(version(db)).toBe(after);
    saveGrinderBurrs(db, 'G', { ...g, history: [g.history[0], { burrs: null, from: '2026-03-10' }] }, new Date('2026-06-01T00:00:00Z'));
    expect(savedAt(db)).toEqual([['', '2026-04-01T00:00:00.000Z'], ['2026-03-10', '2026-06-01T00:00:00.000Z']]);
    expect(version(db)).toBeGreaterThan(after);
  });

  it('includes sets ticked on that grinder, without a row', () => {
    const db = createDb(':memory:');
    tick(db, ['Y burrs', 'X burrs', 'Paper'], ['X burrs', 'A']);
    for (const n of ['Y burrs', 'X burrs', 'A']) db.prepare(`INSERT INTO tool_kinds (name, kind, updated_at) VALUES (?, 'burrs', 'x')`).run(n);
    expect(loadGrinderBurrs(db).get(' G ')).toEqual({ sets: ['A', 'X burrs', 'Y burrs'], history: [], ticked: ['A', 'X burrs', 'Y burrs'] });
    saveGrinderBurrs(db, ' G ', { sets: ['Y burrs', 'B'], history: [] });
    expect(loadGrinderBurrs(db).get(' G ')!.sets).toEqual(['Y burrs', 'B', 'A', 'X burrs']);
  });

  it('a catalog burr ticked with no saved kind is in the grinder\'s sets and ticked', () => {
    const db = createDb(':memory:');
    tick(db, ['SSP High Uniformity']);
    expect(loadGrinderBurrs(db).get(' G ')).toEqual({ sets: ['SSP High Uniformity'], history: [], ticked: ['SSP High Uniformity'] });
  });

  it('two ticked sets are both on the brew fact', () => {
    const db = createDb(':memory:');
    tick(db, ['X burrs', 'Y burrs']);
    expect(loadFacts(db).brews[0].burrs).toEqual(['X burrs', 'Y burrs']);
  });

  it('dropBurrSet takes a set off every grinder and returns what they had', () => {
    const db = createDb(':memory:');
    saveGrinderBurrs(db, 'G', g);
    saveGrinderBurrs(db, 'H', { sets: ['B'], history: [{ burrs: 'B', from: null }] });
    saveGrinderBurrs(db, 'I', { sets: ['A'], history: [] });
    const all = loadGrinderBurrs(db);
    const before = dropBurrSet(db, 'B');
    expect(before).toEqual({ G: g, H: { sets: ['B'], history: [{ burrs: 'B', from: null }] } });
    expect(loadGrinderBurrs(db).get('G')).toEqual({ sets: ['A'], history: [g.history[0]], ticked: [] });
    expect(loadGrinderBurrs(db).has('H')).toBe(false);
    for (const [grinder, was] of Object.entries(before)) saveGrinderBurrs(db, grinder, was);
    expect(loadGrinderBurrs(db)).toEqual(all);
  });
});

describe('removeBurrSet', () => {
  it('leaves the same name kept under another kind (#189)', () => {
    const db = createDb(':memory:');
    db.prepare(`INSERT INTO tool_kinds (name, kind, updated_at) VALUES ('A', 'filter', 'x')`).run();
    saveGrinderBurrs(db, 'G', { sets: ['A'], history: [] });
    expect(removeBurrSet(db, db, 'A')).toEqual({ G: { sets: ['A'], history: [] } });
    expect(db.prepare(`SELECT kind FROM tool_kinds WHERE name = 'A'`).all()).toEqual([{ kind: 'filter' }]);
  });
  // A failure part way through can be tried again, and Undo still gets what the grinders had.
  it.each(['gear_details', 'gear_disowned'])('retries after a failed delete from %s', (table) => {
    const db = createDb(':memory:');
    db.prepare(`INSERT INTO tool_kinds (name, kind, updated_at) VALUES ('A', 'burrs', 'x')`).run();
    saveGearDetails(db, { kind: 'burrs', name: 'A', values: { burrSize: 64 }, imageUrl: null });
    setOwned(db, 'burrs', 'A', false);
    saveGrinderBurrs(db, 'G', { sets: ['A'], history: [] });
    db.exec(`CREATE TEMP TRIGGER fail BEFORE DELETE ON main.${table} BEGIN SELECT RAISE(ABORT, 'no'); END`);
    expect(() => removeBurrSet(db, db, 'A')).toThrow('no');
    db.exec(`DROP TRIGGER fail`);
    expect(removeBurrSet(db, db, 'A')).toEqual({ G: { sets: ['A'], history: [] } });
    expect(getGearDetails(db)).toEqual([]);
    expect(loadDisowned(db).size).toBe(0);
  });
});

describe('parseGrinderBurrs', () => {
  const today = '2026-12-28';
  const parse = (history: unknown, sets: unknown = ['A', 'B']) => parseGrinderBurrs({ sets, history }, today);

  it('trims and dedupes names, sorts and merges the history', () => {
    expect(parse([{ burrs: ' B ', from: today }, { burrs: 'A', from: '2026-01-01' }, { burrs: 'A', from: null }], [' A', 'B', 'A ']))
      .toEqual({ sets: ['A', 'B'], history: [{ burrs: 'A', from: null }, { burrs: 'B', from: today }] });
  });

  it.each([
    ["Default can't start in the future", [{ burrs: 'A', from: '2026-12-29' }]],
    ['Default needs a real date', [{ burrs: 'A', from: '2026-02-30' }]],
    ['Default needs a real date', [{ burrs: 'A', from: 'soon' }]],
    ['Default needs a real date', [{ burrs: 'A', from: '' }]],
    ['Two defaults start on the same day', [{ burrs: 'A', from: '2026-01-01' }, { burrs: 'A', from: '2026-01-01' }]],
    ['Two defaults start on the same day', [{ burrs: 'A', from: null }, { burrs: null, from: null }]],
    ["The default isn't one of this grinder's burr sets", [{ burrs: 'C', from: null }]]
  ])('%s: %j', (error, history) => expect(parse(history)).toEqual({ error }));

  it('rejects anything malformed without throwing', () => {
    for (const raw of [null, 'x', [], {}, { sets: [] }, { sets: 'A', history: [] }, { sets: [''], history: [] }, { sets: ['  '], history: [] },
      { sets: ['a'.repeat(201)], history: [] }, { sets: [1], history: [] }, { sets: [], history: {} }, { sets: [], history: [null] },
      { sets: ['A'], history: [{ burrs: 'A' }] }, { sets: ['A'], history: [{ from: null }] }, { sets: ['A'], history: [{ burrs: 1, from: null }] },
      { sets: ['A'], history: [{ burrs: 'A', from: 20260101 }] }])
      expect(parseGrinderBurrs(raw, today), JSON.stringify(raw)).toEqual({ error: expect.any(String) });
  });
});
