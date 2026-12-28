import { describe, it, expect } from 'vitest';
import { classifyBags, needsDecision, type BagMatch, type MatchBag, type MatchCoffee } from './bagMatch';

const bag = (id: string, over: Partial<MatchBag> = {}): MatchBag => ({
  id,
  name: 'Kebena',
  roaster: 'Acme',
  roastDate: '2026-03-10',
  bcCreatedAt: '2026-03-12T00:00:00.000Z',
  ...over
});
const coffee = (id: number, over: Partial<MatchCoffee> = {}): MatchCoffee => ({
  id,
  slug: `c${id}`,
  roaster: 'Acme',
  coffee_name: 'Kebena',
  roast_date: '2026-03-10',
  status: 'finished',
  created_at: '2026-03-11T00:00:00.000Z',
  has_bag: false,
  ...over
});
const link = (coffeeId: number, strong = true, competing = false): BagMatch => ({ kind: 'link', coffeeId, strong, competing });
const isNew: BagMatch = { kind: 'new' };

describe('classifyBags', () => {
  it('strong and weak links', () => {
    expect(classifyBags([bag('a')], [coffee(1)]).get('a')).toEqual(link(1));
    expect(classifyBags([bag('a', { roastDate: null })], [coffee(1)]).get('a')).toEqual(link(1, false));
    expect(classifyBags([bag('a')], [coffee(1, { roast_date: null })]).get('a')).toEqual(link(1, false));
    expect(classifyBags([bag('a')], [coffee(1, { roaster: 'Other' })]).get('a')).toEqual(isNew);
  });

  it('competing: closest date wins, tie goes to the oldest', () => {
    const closest = classifyBags(
      [bag('old', { roastDate: '2026-03-13', bcCreatedAt: '2026-01-01' }), bag('near', { roastDate: '2026-03-11' })],
      [coffee(1)]
    );
    expect(closest.get('near')).toEqual(link(1));
    expect(closest.get('old')).toEqual(link(1, true, true));

    const tie = classifyBags([bag('b', { bcCreatedAt: '2026-02-02' }), bag('a', { bcCreatedAt: '2026-02-03' })], [coffee(1)]);
    expect(tie.get('b')).toEqual(link(1));
    expect(tie.get('a')).toEqual(link(1, true, true));

    const byId = classifyBags([bag('b'), bag('a')], [coffee(1)]);
    expect(byId.get('a')).toEqual(link(1));
    expect(byId.get('b')).toEqual(link(1, true, true));

    const undated = classifyBags([bag('none', { roastDate: null, bcCreatedAt: '2026-01-01' }), bag('far', { roastDate: '2026-03-17' })], [coffee(1)]);
    expect(undated.get('far')).toEqual(link(1));
    expect(undated.get('none')).toEqual(link(1, false, true));
  });

  it('have: the coffee already has a bag, 7 days yes, 8 days no, missing date no', () => {
    const tracked = [coffee(1, { has_bag: true })];
    const one = (roastDate: string | null, coffees = tracked) => classifyBags([bag('a', { roastDate })], coffees).get('a');
    expect(one('2026-03-17')).toEqual({ kind: 'have', coffeeId: 1 });
    expect(one('2026-03-18')).toEqual(isNew);
    expect(one(null)).toEqual(isNew);
    expect(one('2026-03-10', [coffee(1, { has_bag: true, roast_date: null })])).toEqual(isNew);
    // A coffee still waiting for its bag comes first.
    expect(one('2026-03-10', [...tracked, coffee(2, { roast_date: '2026-03-13' })])).toEqual(link(2));
  });

  it('twins: oldest is new, the rest have null', () => {
    const out = classifyBags(
      [
        bag('c', { bcCreatedAt: '2026-03-14' }),
        bag('a', { bcCreatedAt: '2026-03-12', roaster: 'ACME!', name: 'kébena' }),
        bag('b', { bcCreatedAt: '2026-03-13' }),
        bag('d', { roastDate: '2026-03-11' }),
        bag('e', { roastDate: null }),
        bag('f', { roastDate: null })
      ],
      []
    );
    expect(out.get('a')).toEqual(isNew);
    expect(out.get('b')).toEqual({ kind: 'have', coffeeId: null });
    expect(out.get('c')).toEqual({ kind: 'have', coffeeId: null });
    for (const id of ['d', 'e', 'f']) expect(out.get(id)).toEqual(isNew);
  });

  it('twins: names and roasters with no Latin letters compare as written', () => {
    const kinds = (a: Partial<MatchBag>, b: Partial<MatchBag>) => {
      const out = classifyBags([bag('a', a), bag('b', b)], []);
      return [out.get('a')!.kind, out.get('b')!.kind];
    };
    const roaster = '珈琲店';
    expect(kinds({ roaster, name: 'エチオピア' }, { roaster, name: 'ケニア' })).toEqual(['new', 'new']);
    expect(kinds({ roaster, name: 'Эфиопия' }, { roaster, name: ' эфиопия ' })).toEqual(['new', 'have']);
    expect(kinds({ roaster }, { roaster: '喫茶店' })).toEqual(['new', 'new']);
  });

  it('letters of every script count, accents do not', () => {
    for (const has_bag of [false, true]) {
      const out = classifyBags([bag('a', { roaster: '珈琲店' })], [coffee(1, { roaster: '喫茶店', has_bag })]);
      expect(out.get('a')).toEqual(isNew);
    }
    const same = { roaster: '珈琲店', coffee_name: 'エチオピア' };
    expect(classifyBags([bag('a', { roaster: '珈琲店', name: 'エチオピア' })], [coffee(1, same)]).get('a')).toEqual(link(1));
    expect(classifyBags([bag('a', { name: 'Corazón' })], [coffee(1, { coffee_name: 'Corazon' })]).get('a')).toEqual(link(1));
    const emoji = classifyBags([bag('a', { name: '☕️' }), bag('b', { name: '🍒' })], []);
    expect([emoji.get('a'), emoji.get('b')]).toEqual([isNew, isNew]);
  });

  it('no roaster is new and needs a decision', () => {
    const out = classifyBags([bag('a', { roaster: null }), bag('b', { roaster: null })], [coffee(1)]);
    expect(out.get('a')).toEqual(isNew);
    expect(out.get('b')).toEqual(isNew);
    expect(needsDecision(out.get('a')!, null)).toBe(true);
  });

  it('1,400 bags against 1,400 coffees in under 500 ms', () => {
    const n = 1400;
    const name = (i: number) => `Lot ${(i * 7919) % 10007} Washing Station`;
    const coffees = Array.from({ length: n }, (_, i) => coffee(i + 1, { roaster: `Roaster ${i % 40}`, coffee_name: name(i), has_bag: i % 2 === 0 }));
    const bags = Array.from({ length: n }, (_, i) => bag(`b${i}`, { roaster: `Roaster ${i % 40}`, name: name(i) }));
    const start = performance.now();
    const out = classifyBags(bags, coffees);
    expect(performance.now() - start).toBeLessThan(500);
    expect(out.size).toBe(n);
  });
});

describe('needsDecision', () => {
  it.each<[string, BagMatch, string | null, boolean]>([
    ['new', isNew, 'Acme', false],
    ['new, no roaster', isNew, null, true],
    ['strong link', link(1), 'Acme', false],
    ['weak link', link(1, false), 'Acme', true],
    ['competing link', link(1, true, true), 'Acme', true],
    ['have a coffee', { kind: 'have', coffeeId: 1 }, 'Acme', true],
    ['have a twin', { kind: 'have', coffeeId: null }, 'Acme', true]
  ])('%s', (_label, match, roaster, expected) => {
    expect(needsDecision(match, roaster)).toBe(expected);
  });
});
