import { describe, it, expect, beforeEach } from 'vitest';


import { getDb } from '#lib/server/db.ts';
import { createCoffee } from '#lib/server/coffees.ts';
import { saveGrinderBurrs } from '#lib/server/burrs.ts';
import { addMark, deleteMark, linkMarks, marksFor, biasLine, type MarkView } from './outcome';
import type { Suggestion } from './suggest';

const db = getDb();
const mk = (roaster: string, name: string) => {
  const c = createCoffee(db, { roaster, coffee_name: name, origin: 'Kenya', roast_level: 'Light', processing: 'Washed', amount_g: 250, cost: 20,
    roast_date: '2026-09-01', frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null });
  db.prepare(`INSERT INTO beanconqueror_beans (id, name, roaster, imported_at, coffee_id) VALUES (?, ?, ?, 'x', ?)`).run(`bean${c.id}`, name, roaster, c.id);
  return c;
};
db.exec(`INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('g1', 'ZP6', 'x');
  INSERT INTO beanconqueror_methods (id, name, imported_at) VALUES ('m1', 'V60 - Cafec Abaca', 'x');`);
const a = mk('Sey', 'Kiambu');
const b = mk('Onyx', 'Other');
const brew = (c: { id: number }, at: string, grind = '5.5', temp = 94) =>
  Number(db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, mill_id, grind_setting, rating, ground_coffee_g,
    brew_temperature, water_amount_g, imported_at) VALUES (?, ?, 'm1', 'g1', ?, 8, 15, ?, 250, 'x')`).run(at, `bean${c.id}`, grind, temp).lastInsertRowid);
const row = (setting: string, value: string | null) => ({ setting, value, reason: '', tier: 1, confidence: 'good', evidence: [], link: null });
const sug = { rows: [row('grind', '5.5'), row('temp', '94°C'), row('dose', '15g'), row('recipe', null), row('water', null)],
  confidence: 'good', basis: '', lastNote: 'secret note' } as unknown as Suggestion;
const gear = { grinder: 'ZP6', dripper: 'V60', filter: 'Cafec Abaca' };
const mark = (c: { id: number }, now: string) => addMark(db, { coffeeId: c.id, gear, suggestion: sug, now: new Date(now) });

const NOW = new Date('2026-10-20T20:00:00Z');
const link = (now = NOW) => linkMarks(db, now);

beforeEach(() => db.exec(`DELETE FROM brew_now_marks; DELETE FROM beanconqueror_brews;`));

describe('outcome', () => {
  it('links a later brew and shows what changed, without notes', () => {
    mark(a, '2026-10-20T14:00:00Z'); // 08:00 local (MDT)
    brew(a, '2026-10-20T09:30:00.000Z', '6.0', 94);
    expect(link()).toBe(1);
    const [m] = marksFor(db, a.id);
    expect(m).toMatchObject({ markedLocal: '2026-10-20T08:00', status: 'linked', rating: 8, gear });
    expect(m.diffs).toEqual([
      { setting: 'grind', suggested: '5.5', actual: '6.0' },
      { setting: 'dose', suggested: '15g', actual: '15g' }
    ].filter((d) => d.suggested !== d.actual));
    expect(JSON.stringify(m)).not.toContain('secret');
  });
  it('leaves a mark pending when the only brew is earlier', () => {
    brew(a, '2026-10-20T07:00:00.000Z');
    mark(a, '2026-10-20T14:00:00Z');
    expect(link()).toBe(0);
    expect(marksFor(db, a.id)[0]).toMatchObject({ status: 'pending', brewId: null, diffs: [], rating: null });
  });
  it('links only the latest of two marks before one brew; the older is skipped', () => {
    mark(a, '2026-10-20T14:00:00Z');
    mark(a, '2026-10-20T15:00:00Z');
    const id = brew(a, '2026-10-20T10:30:00.000Z');
    expect(link()).toBe(1);
    expect(marksFor(db, a.id).map((m) => [m.markedLocal, m.status, m.brewId])).toEqual([
      ['2026-10-20T09:00', 'linked', id], ['2026-10-20T08:00', 'skipped', null]
    ]);
  });
  it('never links a brew of another coffee, and a second run is a no-op', () => {
    mark(a, '2026-10-20T14:00:00Z');
    brew(b, '2026-10-20T10:30:00.000Z');
    expect(link()).toBe(0);
    brew(a, '2026-10-20T11:00:00.000Z');
    expect(link()).toBe(1);
    expect(link()).toBe(0);
  });
  it('treats a linked mark whose brew was deleted as pending and re-links it later', () => {
    mark(a, '2026-10-20T14:00:00Z');
    const id = brew(a, '2026-10-20T10:30:00.000Z');
    link();
    db.prepare('DELETE FROM beanconqueror_brews WHERE id = ?').run(id);
    expect(marksFor(db, a.id)[0]).toMatchObject({ status: 'pending', diffs: [], brewId: null });
    const next = brew(a, '2026-10-21T07:30:00.000Z');
    expect(link()).toBe(1);
    expect(marksFor(db, a.id)[0]).toMatchObject({ status: 'linked', brewId: next });
  });
  it('returns at most 5, newest first', () => {
    for (let i = 0; i < 7; i++) mark(a, `2026-10-2${i}T14:00:00Z`);
    const m = marksFor(db, a.id);
    expect(m).toHaveLength(5);
    expect(m[0].markedLocal > m[4].markedLocal).toBe(true);
  });
  it('links a brew logged in the same minute as the mark', () => {
    mark(a, '2026-10-20T14:00:00Z');
    brew(a, '2026-10-20T14:00:30.000Z');
    expect(link()).toBe(1);
  });
  it('compares grind numerically, trims water, and holds the recipe diff until a recipe matches', () => {
    addMark(db, { coffeeId: a.id, gear, now: new Date('2026-10-20T14:00:00Z'),
      suggestion: { ...sug, rows: [row('grind', '5'), row('temp', '94°C'), row('dose', '15g'), row('recipe', 'Rec'), row('water', 'Soft')] } as unknown as Suggestion });
    db.exec(`INSERT INTO beanconqueror_waters (id, name, imported_at) VALUES ('w1', 'Soft ', 'x')`);
    const id = brew(a, '2026-10-20T10:30:00.000Z', '5.0', 94);
    db.prepare(`UPDATE beanconqueror_brews SET water_id = 'w1' WHERE id = ?`).run(id);
    link();
    expect(marksFor(db, a.id)[0].diffs).toEqual([]);
  });
});

describe('marks expire after 24 h (E10)', () => {
  it('a pending mark with no brew in 24 h expires; a late brew no longer links it', () => {
    mark(a, '2026-10-20T14:00:00Z');
    expect(link(new Date('2026-10-21T13:00:00Z'))).toBe(0);
    expect(marksFor(db, a.id)[0].status).toBe('pending');
    brew(a, '2026-10-21T09:00:00.000Z'); // 27 h after the mark
    expect(link(new Date('2026-10-21T15:00:00Z'))).toBe(0);
    expect(marksFor(db, a.id)[0]).toMatchObject({ status: 'expired', brewId: null });
  });
  it('a brew within 24 h still links', () => {
    mark(a, '2026-10-20T14:00:00Z');
    brew(a, '2026-10-21T07:59:00.000Z');
    expect(link(new Date('2026-10-22T20:00:00Z'))).toBe(1);
  });
  it('deleteMark removes only a pending mark', () => {
    mark(a, '2026-10-20T14:00:00Z');
    mark(b, '2026-10-20T14:00:00Z');
    brew(b, '2026-10-20T10:30:00.000Z');
    link();
    const [pending] = marksFor(db, a.id), [linked] = marksFor(db, b.id);
    expect(deleteMark(db, linked.id)).toBe(false);
    expect(deleteMark(db, pending.id)).toBe(true);
    expect(marksFor(db, a.id)).toEqual([]);
  });
  it('a followed grind range counts as no difference', () => {
    addMark(db, { coffeeId: a.id, gear, now: new Date('2026-10-20T14:00:00Z'),
      suggestion: { ...sug, rows: [row('grind', '5.5–5.7'), row('temp', '94°C'), row('dose', '15g'), row('recipe', null), row('water', null)] } as unknown as Suggestion });
    brew(a, '2026-10-20T10:30:00.000Z', '5.6', 94);
    link();
    expect(marksFor(db, a.id)[0].diffs).toEqual([]);
  });
});

describe('biasLine', () => {
  const m = (grind: [string, string] | null, temp: [string, string] | null, status: MarkView['status'] = 'linked'): MarkView => ({
    id: 1, markedLocal: '', status, gear, rating: null, brewId: status === 'linked' ? 1 : null,
    diffs: [...(grind ? [{ setting: 'grind' as const, suggested: grind[0], actual: grind[1] }] : []),
      ...(temp ? [{ setting: 'temp' as const, suggested: temp[0], actual: temp[1] }] : [])]
  });
  it('needs two linked tries and a consistent direction', () => {
    expect(biasLine([m(['5.5', '5.0'], null)])).toBeNull();
    expect(biasLine([m(['5.5', '5.0'], null), m(null, null, 'pending'), m(null, null)])).toBeNull(); // one real diff only
    expect(biasLine([m(['5.5', '5.0'], null), m(['5.5', '6.0'], null)])).toBeNull(); // mixed
  });
  it('says which way grind and temp lean', () => {
    const t = ['94°C', '95°C'] as [string, string];
    expect(biasLine([m(['5.5', '5.0'], t), m(['5.5', '4.5'], t), m(null, null), m(['5.5', '5.1'], t)]))
      .toBe('Last 4 tries: lower grind setting than suggested 3\u00d7, temp +0.8 \u00b0C on average');
  });
});

describe('grind across grinders and burr sets', () => {
  db.exec(`INSERT OR IGNORE INTO beanconqueror_grinders (id, name, imported_at) VALUES ('g2', 'A4Z', 'x')`);
  let n = 0;
  // A brew with burr sets ticked on it, on either grinder.
  const on = (sets: string[], o: { mill?: string; grind?: string | null; temp?: number; at?: string } = {}) => {
    const uuid = `u${++n}`;
    const id = brew(a, o.at ?? '2026-10-20T09:30:00.000Z', '6.0', o.temp ?? 94);
    db.prepare(`UPDATE beanconqueror_brews SET bc_uuid = ?, mill_id = ?, grind_setting = ? WHERE id = ?`).run(uuid, o.mill ?? 'g1', o.grind === undefined ? '6.0' : o.grind, id);
    for (const set of sets) {
      db.prepare(`INSERT OR IGNORE INTO beanconqueror_method_tools (uuid, method_id, name) VALUES (?, 'm1', ?)`).run(set, set);
      db.prepare(`INSERT OR IGNORE INTO tool_kinds (name, kind, updated_at) VALUES (?, 'burrs', 'x')`).run(set);
      db.prepare(`INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES (?, ?)`).run(uuid, set);
    }
    return id;
  };
  const marked = (burrs: string | null, storeBurrs = true, suggestion = sug, at = '2026-10-20T14:00:00Z') =>
    addMark(db, { coffeeId: a.id, gear: { ...gear, burrs }, storeBurrs, suggestion, now: new Date(at) });
  const tried = () => { link(); return marksFor(db, a.id)[0]; };
  const settings = (m: MarkView) => m.diffs.map((d) => d.setting);

  it.each([
    ['another grinder', ['Set A'], 'g2', 'grinder'],
    ['other burrs', ['Set B'], 'g1', 'burrs'],
    ['two sets ticked', ['Set A', 'Set B'], 'g1', 'burrs'],
    ['stock burrs', [], 'g1', 'burrs']
  ])('leaves the grind out for a brew on %s, and still compares the rest', (_, sets, mill, why) => {
    marked('Set A');
    const id = on(sets, { mill, temp: 96 });
    const m = tried();
    expect(m).toMatchObject({ status: 'linked', brewId: id, grindOther: why });
    expect(settings(m)).toEqual(['temp']);
    expect(m.gear).toEqual(gear); // the set's name stays in the database
  });
  it('compares the same set, and stock against stock, as before', () => {
    marked('Set A');
    on(['Set A']);
    expect(tried()).toMatchObject({ diffs: [{ setting: 'grind', suggested: '5.5', actual: '6.0' }] });
    expect(tried().grindOther).toBeUndefined();
    db.exec(`DELETE FROM brew_now_marks; DELETE FROM beanconqueror_brews`);
    marked(null);
    on([]);
    expect(settings(tried())).toEqual(['grind']);
    expect(tried().grindOther).toBeUndefined();
  });
  it('checks the grinder only for a mark with no burrs stored', () => {
    marked('Set A', false);
    on(['Set B']);
    expect(settings(tried())).toEqual(['grind']);
    expect(tried().grindOther).toBeUndefined();
    db.exec(`DELETE FROM brew_now_marks; DELETE FROM beanconqueror_brews`);
    marked('Set A', false);
    on(['Set A'], { mill: 'g2' });
    expect(tried().grindOther).toBe('grinder');
  });
  it('still compares a try on stock once the stock burrs are named, and after that is undone', () => {
    const history = (burrs: string[]) => saveGrinderBurrs(db, 'ZP6', { sets: burrs, history: burrs.map((b) => ({ burrs: b, from: null })) });
    marked(null);
    on([]);
    try {
      history(['Set N']);
      expect(settings(tried())).toEqual(['grind']);
      expect(tried().grindOther).toBeUndefined();
      expect(db.prepare(`SELECT burrs FROM brew_now_marks`).get()!.burrs).toBe(''); // read, not rewritten
    } finally { history([]); }
    expect(settings(tried())).toEqual(['grind']);
    expect(tried().grindOther).toBeUndefined();
    db.exec(`DELETE FROM brew_now_marks; DELETE FROM beanconqueror_brews`);
    marked(null);
    on(['Set B']); // stock still listed
    expect(tried().grindOther).toBe('burrs');
  });
  it("stores a set's name, '' for stock, null when there was nothing to pick", () => {
    marked('Set A');
    marked(null);
    marked(null, false);
    expect(db.prepare(`SELECT burrs FROM brew_now_marks ORDER BY id`).all().map((r) => r.burrs)).toEqual(['Set A', '', null]);
  });
  it('has nothing to compare when the suggestion or the brew has no grind', () => {
    const noGrind = { ...sug, rows: [row('grind', null), row('temp', '94°C')] } as unknown as Suggestion;
    marked('Set A', true, noGrind);
    on(['Set B'], { mill: 'g2' });
    expect(tried().diffs[0]).toEqual({ setting: 'grind', suggested: null, actual: '6.0' });
    expect(tried().grindOther).toBeUndefined();
    db.exec(`DELETE FROM brew_now_marks; DELETE FROM beanconqueror_brews`);
    marked('Set A');
    on(['Set B'], { grind: null });
    expect(tried().diffs[0]).toEqual({ setting: 'grind', suggested: '5.5', actual: null });
    expect(tried().grindOther).toBeUndefined();
  });
  it('keeps another grinder\'s setting out of the last-tries line', () => {
    marked('Set A', true, sug, '2026-10-18T14:00:00Z');
    on(['Set A'], { at: '2026-10-18T09:30:00.000Z' });
    marked('Set A', true, sug, '2026-10-19T14:00:00Z');
    on(['Set A'], { at: '2026-10-19T09:30:00.000Z' });
    marked('Set A');
    on(['Set A'], { mill: 'g2', grind: '1.0' }); // would read as "lower", hiding the two "higher"
    link(new Date('2026-10-20T15:00:00Z'));
    expect(biasLine(marksFor(db, a.id))).toBe('Last 3 tries: higher grind setting than suggested 2×');
  });
});
