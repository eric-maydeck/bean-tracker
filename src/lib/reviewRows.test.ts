import { describe, expect, it } from 'vitest';
import { classifyBags, type MatchCoffee } from './bagMatch';
import {
  conflicts, createdText, initialChoices, keepChoices, keptText, lastBatchText, matchesSearch, missingRoaster, reconcile,
  roasterChoice, selectAll,
  submitLabel, toRows, withRoasters, type ReviewRow
} from './reviewRows';

const bag = (id: string, over: Partial<ReviewRow> = {}): ReviewRow => ({
  id, name: `Coffee ${id}`, roaster: 'Fennel Roasters', roastDate: '2026-11-02', bcCreatedAt: `2026-11-0${id.length}`,
  origin: null, stage: 'backlog', reviewed: false, ...over
});
const coffee = (id: number, over: Partial<MatchCoffee> = {}): MatchCoffee => ({
  id, slug: `c${id}`, roaster: 'Fennel Roasters', coffee_name: 'Halo Beriti', roast_date: '2026-11-02', status: 'open',
  created_at: '2026-11-03', has_bag: false, ...over
});

const bags = [
  bag('a'),
  bag('b', { name: 'Halo Beriti' }), // strong suggestion
  bag('c', { name: 'Gesha', roastDate: null }), // weak: coffee 2 has a date, the bag none
  bag('d', { roaster: null }),
  bag('e', { reviewed: true })
];
const coffees = [coffee(1), coffee(2, { coffee_name: 'Gesha' })];
const matches = classifyBags(bags, coffees);
const start = () => initialChoices(bags, matches);
const ticked = (c: ReturnType<typeof start>) => [...c].filter(([, x]) => x.ticked).map(([id]) => id);

describe('initialChoices', () => {
  it('ticks what needs no decision and was never passed by, and starts a suggestion as a link', () => {
    const c = start();
    expect(ticked(c)).toEqual(['a', 'b']);
    expect(c.get('b')!.coffeeId).toBe(1);
    expect(c.get('c')).toMatchObject({ coffeeId: 2, ticked: false });
    expect(c.get('a')).toEqual({ ticked: true, stage: 'backlog', coffeeId: null, roaster: '', gift: false, match: { kind: 'new' } });
  });
});

describe('selectAll', () => {
  const all = new Set(bags.map((b) => b.id));
  const none = () => selectAll(bags, matches, start(), all, false).choices;

  it('ticks what needs no decision, reviewed bags too, and counts the rest', () => {
    const r = selectAll(bags, matches, none(), all, true);
    expect(ticked(r.choices)).toEqual(['a', 'b', 'e']);
    expect(r.skipped).toBe(2);
  });
  it('leaves a row ticked by hand and does not count it', () => {
    const c = start();
    c.set('c', { ...c.get('c')!, ticked: true });
    const r = selectAll(bags, matches, c, all, true);
    expect(ticked(r.choices)).toContain('c');
    expect(r.skipped).toBe(1);
  });
  it('acts only on the rows a search shows', () => {
    expect(ticked(selectAll(bags, matches, none(), new Set(['a', 'd']), true).choices)).toEqual(['a']);
    expect(ticked(selectAll(bags, matches, start(), new Set(['a']), false).choices)).toEqual(['b']);
  });
  it('does not change the choices it was given', () => {
    const c = start();
    selectAll(bags, matches, c, all, false);
    expect(ticked(c)).toEqual(['a', 'b']);
  });
});

describe('conflicts and missing roasters', () => {
  it('flags every ticked row sharing a coffee', () => {
    const c = start();
    c.set('a', { ...c.get('a')!, coffeeId: 1 });
    expect([...conflicts(c)].sort()).toEqual(['a', 'b']);
    c.set('a', { ...c.get('a')!, ticked: false });
    expect(conflicts(c).size).toBe(0);
  });
  it('flags a ticked create with no roaster, not a link', () => {
    const c = start();
    c.set('d', { ...c.get('d')!, ticked: true });
    expect([...missingRoaster(bags, c)]).toEqual(['d']);
    c.set('d', { ...c.get('d')!, coffeeId: 2 });
    expect(missingRoaster(bags, c).size).toBe(0);
  });
});

describe('typed roasters', () => {
  const site = [coffee(1)];
  const waiting = [bag('d', { roaster: null, name: 'Halo Beriti' })];

  it('resolves a typed roaster to the account spelling before matching', () => {
    const [b] = withRoasters(waiting, new Map([['d', 'Fennel']]), ['Fennel Roasters']);
    expect(b.roaster).toBe('Fennel Roasters');
    expect(classifyBags([b], site).get('d')).toMatchObject({ kind: 'link', coffeeId: 1 });
  });
  it('uses a listed bag spelling when the site has none, and leaves a blank one empty', () => {
    const list = [bag('x', { roaster: 'Moss Coffee Co' }), ...waiting];
    expect(withRoasters(list, new Map([['d', 'moss']]), [])[1].roaster).toBe('Moss Coffee Co');
    expect(withRoasters(list, new Map([['d', '  ']]), [])[1].roaster).toBeNull();
  });
  it('keeps a coffee linked by hand', () => {
    const choices = initialChoices(waiting, classifyBags(waiting, site));
    choices.set('d', { ...choices.get('d')!, ticked: true, coffeeId: 9 });
    const typed = withRoasters(waiting, new Map([['d', 'Fennel']]), ['Fennel Roasters']);
    const m = classifyBags(typed, site).get('d')!;
    expect(roasterChoice(typed[0], 'Fennel', m, choices)).toMatchObject({ roaster: 'Fennel', coffeeId: 9, ticked: true });
  });
  it('ticks the row unless the match needs a decision or another ticked row has that coffee', () => {
    const choices = initialChoices(waiting, classifyBags(waiting, site));
    const typed = withRoasters(waiting, new Map([['d', 'Fennel']]), ['Fennel Roasters']);
    const m = classifyBags(typed, site).get('d')!;
    expect(roasterChoice(typed[0], 'Fennel', m, choices)).toMatchObject({ roaster: 'Fennel', coffeeId: 1, ticked: true });
    const taken = new Map(choices).set('z', { ...choices.get('d')!, ticked: true, coffeeId: 1 });
    expect(roasterChoice(typed[0], 'Fennel', m, taken)).toMatchObject({ coffeeId: 1, ticked: false });
    expect(roasterChoice(waiting[0], '', { kind: 'new' }, choices)).toMatchObject({ roaster: '', coffeeId: null, ticked: false });
  });
});

describe('keepChoices', () => {
  it('keeps what the person chose, starts new bags fresh and drops gone ones', () => {
    const old = start();
    old.set('a', { ...old.get('a')!, ticked: false, stage: 'archive' });
    const next = [bags[0], bags[1], bag('new')];
    const kept = keepChoices(next, classifyBags(next, coffees), old, new Set([1, 2]));
    expect([...kept.keys()]).toEqual(['a', 'b', 'new']);
    expect(kept.get('a')).toMatchObject({ ticked: false, stage: 'archive' });
    expect(kept.get('new')!.ticked).toBe(true);
  });
  it('brings a row that left the list back with the choice it had', () => {
    const old = start();
    old.set('a', { ...old.get('a')!, ticked: false, stage: 'archive' });
    // The page passes every choice it has seen, rows that are gone too.
    const without = keepChoices(bags.slice(1), classifyBags(bags.slice(1), coffees), old, new Set([1, 2]));
    const back = keepChoices(bags, matches, new Map([...old, ...without]), new Set([1, 2]));
    expect(back.get('a')).toMatchObject({ ticked: false, stage: 'archive' });
  });
  it('unticks a row whose new match needs a decision', () => {
    const old = start();
    const have = [...coffees, coffee(3, { coffee_name: 'Coffee a', has_bag: true })];
    const kept = keepChoices(bags, classifyBags(bags, have), old, new Set([1, 2]));
    expect(kept.get('a')).toMatchObject({ ticked: false, match: { kind: 'have', coffeeId: 3 } });
    expect(kept.get('b')!.ticked).toBe(true);
  });
  it('leaves a row ticked by hand when its match is the same', () => {
    const old = start();
    old.set('c', { ...old.get('c')!, ticked: true });
    expect(keepChoices(bags, matches, old, new Set([1, 2])).get('c')!.ticked).toBe(true);
  });
  it('drops a link to a coffee that is taken or gone', () => {
    const kept = keepChoices(bags, matches, start(), new Set([2]));
    expect(kept.get('b')).toMatchObject({ coffeeId: null, ticked: false });
  });
});

describe('reconcile', () => {
  const late = [...coffees, coffee(3, { coffee_name: 'Coffee a' })]; // a suggestion for row a appears

  it('unticks a Create row that gets a suggestion, strong too, and moves it there', () => {
    const next = reconcile(bags, classifyBags(bags, late), start());
    expect(next.get('a')).toMatchObject({ ticked: false, coffeeId: 3 });
    expect(next.get('b')).toMatchObject({ ticked: true, coffeeId: 1 });
  });
  it('leaves a Create row chosen over a suggestion it already had', () => {
    const c = start();
    c.set('b', { ...c.get('b')!, coffeeId: null });
    expect(reconcile(bags, matches, c).get('b')).toMatchObject({ ticked: true, coffeeId: null });
  });
  it('leaves a row linked by hand ticked when its match changes', () => {
    const c = start();
    c.set('a', { ...c.get('a')!, ticked: true, coffeeId: 2 });
    const have = [...coffees, coffee(3, { coffee_name: 'Coffee a', has_bag: true })];
    expect(reconcile(bags, classifyBags(bags, have), c).get('a')).toMatchObject({ ticked: true, coffeeId: 2, match: { kind: 'have' } });
  });
  it('does the same after a reload', () => {
    const kept = keepChoices(bags, classifyBags(bags, late), start(), new Set([1, 2, 3]));
    expect(kept.get('a')).toMatchObject({ ticked: false, coffeeId: 3 });
  });
});

describe('toRows and labels', () => {
  const choice = { ticked: true, stage: 'open' as const, coffeeId: null, roaster: '', gift: false, match: { kind: 'new' as const } };

  it('sends ticked rows only, oldest first, with a stage or a coffee', () => {
    const c = new Map([
      ['new', { ...choice, roaster: ' Moss ', gift: true }],
      ['skip', { ...choice, ticked: false }],
      ['old', { ...choice, coffeeId: 3, roaster: 'x', gift: true }]
    ]);
    expect(toRows(c)).toEqual([{ bagId: 'old', coffeeId: 3 }, { bagId: 'new', stage: 'open', roaster: 'Moss', gift: true }]);
  });
  it('names both counts', () => {
    const of = (creates: number, links: number) => new Map(Array.from({ length: creates + links }, (_, i) =>
      [String(i), { ...choice, coffeeId: i < creates ? null : i }]));
    expect(submitLabel(of(283, 2))).toBe('Create 283 coffees, link 2');
    expect(submitLabel(of(1, 0))).toBe('Create 1 coffee');
    expect(submitLabel(of(0, 2))).toBe('Link 2 coffees');
    expect(submitLabel(of(0, 1))).toBe('Link 1 coffee');
    expect(submitLabel(of(0, 0))).toBe('Create coffees');
  });
  it('words a batch and what an undo kept', () => {
    expect(createdText(283, 2)).toBe('283 coffees created, 2 linked');
    expect(createdText(1, 0)).toBe('1 coffee created');
    expect(createdText(0, 2)).toBe('2 coffees linked');
    expect(lastBatchText(283, 2)).toBe('283 coffees, 2 linked');
    expect(lastBatchText(1, 0)).toBe('1 coffee');
    expect(lastBatchText(0, 2)).toBe('2 coffees linked');
    expect(keptText({ removed: 281, unlinked: 0, kept: 2 })).toBe('281 removed, 2 kept because you changed them.');
    expect(keptText({ removed: 3, unlinked: 1, kept: 0 })).toBeNull();
  });
});

describe('matchesSearch', () => {
  it('looks in name, roaster and origin, ignoring case and accents', () => {
    const b = bag('a', { name: 'Corazón', origin: 'Peru' });
    for (const q of ['corazon', 'FENNEL', 'per', '  ']) expect(matchesSearch(b, q)).toBe(true);
    expect(matchesSearch(b, 'kenya')).toBe(false);
  });
});
