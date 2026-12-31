import { describe, it, expect } from 'vitest';
import { roastOf } from './testRoast';
import { pick, RECORDS, recordsTab, type RecordsCtx } from './records';
import type { BrewFact, BagFact } from './facts';
import { brewGroup, lowFirst, type Ratings } from '#lib/insightsUrl.ts';
import { leaderboard } from './leaderboards';

const brew = (o: Partial<BrewFact>): BrewFact => ({
  id: 0, coffeeId: 1, localTime: '', localDate: '2026-09-15', backfilled: false, dose: null, rating: null, roaster: null, origin: null,
  processGroup: 'Washed', roastLevel: null, decaf: false, brewer: null, brewerType: 'pourover', waterG: null, ratio: null, grind: null, dripper: null, filter: null, water: null, waterProfile: null,
  restDays: null, costPerBrew: null, brewTimeSeconds: null, bloomSeconds: null, grinder: null, hasNote: false, brewIndex: 0, tempC: null, ...roastOf(o.roastLevel), ...o, group: o.group ?? brewGroup(o.brewerType ?? 'pourover')
});
const bag = (o: Partial<BagFact>): BagFact => ({
  id: 0, status: 'open', purchaseDate: null, cost: null, amountG: null, roaster: 'R', name: 'C', slug: null, processing: null,
  origin: null, processGroup: 'Washed', roastLevel: null, decaf: false, firstBrew: null, lastBrew: null, bagRating: null, subscriptionId: null, ...roastOf(o.roastLevel), ...o
});
const BAGS = [1, 2, 3, 4].map((id) => bag({ id, name: `Bag ${id}`, slug: `bag-${id}` }));
// Consecutive rated brews of one bag, one per ten minutes from 09:00.
const rated = (coffeeId: number, ratings: number[], date = '2026-07-01'): BrewFact[] =>
  ratings.map((rating, i) => {
    const m = 540 + i * 10;
    const hh = String(Math.floor(m / 60)).padStart(2, '0'), mm = String(m % 60).padStart(2, '0');
    return brew({ coffeeId, rating, localDate: date, localTime: `${date}T${hh}:${mm}` });
  });
const run = (key: string, brews: BrewFact[], bags: BagFact[] = BAGS, ratings: Ratings = 'all') =>
  pick(RECORDS.find((r) => r.key === key)!.run({ brews, bags, ratings, today: '2026-10-11' }),
       RECORDS.find((r) => r.key === key)!.dir);

describe('pick', () => {
  it('ties: earliest wins, rest listed in date order', () => {
    const h = (date: string) => ({ label: date, date });
    expect(pick([{ value: 9, holder: h('2026-03-02') }, { value: 9, holder: h('2026-03-01') },
                 { value: 8, holder: h('2026-01-01') }], 'max'))
      .toEqual({ value: 9, holder: h('2026-03-01'), ties: [h('2026-03-02')] });
  });
  it('ties keep two unlinked beans of one name apart', () => {
    const h = (sub: string) => ({ label: 'Loose', sub, date: '2026-03-01', unlinked: true as const });
    expect(pick([{ value: 1, holder: h('A') }, { value: 1, holder: h('B') }, { value: 1, holder: h('A') }], 'max')?.ties).toEqual([h('B')]);
  });
  it('empty → null', () => expect(pick([], 'max')).toBeNull());
  it('ties name each bag once, at its earliest', () => {
    const h = (label: string, date: string) => ({ label, href: `/coffees/${label}`, date });
    expect(pick([{ value: 1, holder: h('a', '2026-03-02') }, { value: 1, holder: h('a', '2026-03-01') },
                 { value: 1, holder: h('b', '2026-03-03') }, { value: 1, holder: h('a', '2026-03-04') }], 'min'))
      .toEqual({ value: 1, holder: h('a', '2026-03-01'), ties: [h('b', '2026-03-03')] });
  });
});

describe('grind speed records', () => {
  // Per bag: 10 brews at each speed (3 bags: 30 paired brews per band, solid).
  const at = (id: number, rpm: number, r: number, date: string) => rated(id, Array(10).fill(r), date).map((b) => ({ ...b, rpm }));
  const speeds = [1, 2, 3].flatMap((id) => [...at(id, 1000, 5, `2026-07-0${id}`), ...at(id, 1500, 9, `2026-08-0${id}`)]);
  it('favorite is the higher delta, least the lower; holder links to the Gear section', () => {
    expect(run('favoriteSpeed', speeds)).toMatchObject({ holder: { label: '~1,500 RPM', href: '/stats?tab=gear#gear-speeds', date: '2026-08-03' } });
    expect(run('favoriteSpeed', speeds)!.value).toBeGreaterThan(0);
    expect(run('leastSpeed', speeds)).toMatchObject({ holder: { label: '~1,000 RPM', date: '2026-07-03' } });
    expect(run('leastSpeed', speeds)!.value).toBeLessThan(0);
  });
  it('tile value is finite and the shown mean is the same band value (no +NaN)', () => {
    for (const k of ['favoriteSpeed', 'leastSpeed']) {
      const r = run(k, speeds)!;
      expect(Number.isFinite(r.mean)).toBe(true);
      expect(r.mean).toBe(r.value);
    }
  });
  it('baseline is per grinder, and bags brewed at one speed only still count', () => {
    const g = (id: number, rpm: number, r: number, grinder: string) => rated(id, Array(10).fill(r)).map((b) => ({ ...b, rpm, grinder }));
    // Grinder A (average 7): bags 1-3 only at 1000 (6), bags 4-6 only at 1500 (8). Grinder B (average 3): bags 7-12 only at 1000 (3).
    const rows = [1, 2, 3].flatMap((i) => g(i, 1000, 6, 'A')).concat([4, 5, 6].flatMap((i) => g(i, 1500, 8, 'A')), [7, 8, 9, 10, 11, 12].flatMap((i) => g(i, 1000, 3, 'B')));
    expect(run('favoriteSpeed', rows)).toMatchObject({ holder: { label: '~1,500 RPM' } });
    expect(run('favoriteSpeed', rows)!.value).toBeCloseTo(1);
    expect(run('leastSpeed', rows)).toMatchObject({ holder: { label: '~1,000 RPM' } });
    expect(run('leastSpeed', rows)!.value).toBeCloseTo(-1 / 3); // (3 bags at -1, 6 at 0) / 9 bags
  });
  it('one solid row decides nothing; thin rows do not qualify', () => {
    const onlyOne = speeds.filter((b) => b.rpm === 1500);
    expect(run('favoriteSpeed', onlyOne)).toBeNull();
    expect(run('leastSpeed', onlyOne)).toBeNull();
    const thin = [...speeds, ...at(1, 2000, 10, '2026-09-01')]; // one bag: not solid
    expect(run('favoriteSpeed', thin)!.holder.label).toBe('~1,500 RPM');
    expect(run('leastSpeed', thin)!.holder.label).toBe('~1,000 RPM');
    expect(run('favoriteSpeed', speeds.filter((b) => b.coffeeId! < 3))).toBeNull(); // 2 bags
  });
  it('follows Current/All ratings and the Period', () => {
    const early = speeds.map((b) => ({ ...b, localDate: '2026-05-01' }));
    expect(run('favoriteSpeed', early, BAGS, 'current')).toBeNull(); // pre-cutoff ratings don't count
    expect(run('favoriteSpeed', early, BAGS, 'all')).not.toBeNull();
    const tile = (start: string) => tileOf(recordsTab(speeds, BAGS, { ...CTX, period: { start, end: '2026-10-11' } }), 'favoriteSpeed');
    expect(tile('2026-01-01')).toBeDefined();
    expect(tile('2026-08-01')).toBeUndefined(); // only the 1,500 band left in the Period
  });
});

describe('taste', () => {
  it('best bag needs ≥4 counted rated brews (one-bag rule)', () => {
    // Bag 1: three 9.5s. Bag 2: four 8s. Best bag goes to bag 2.
    const brews = [...rated(1, [9.5, 9.5, 9.5]), ...rated(2, [8, 8, 8, 8])];
    expect(run('bestBag', brews)?.holder.label).toBe('Bag 2');
  });
  it('dialed in = mean of the top ⌈n/2⌉', () =>
    expect(run('bestBagDialed', rated(1, [5, 9, 9, 10]))?.value).toBe(9.5));
  it('biggest dial-in jump between consecutive rated brews', () => {
    const p = run('dialJump', rated(1, [1, 8.5, 7]));
    expect(p).toMatchObject({ value: 7.5, detail: '1 → 8.5' });
  });
  it('biggest climb: first → best', () =>
    expect(run('climb', rated(1, [2.5, 4, 9, 6]))).toMatchObject({ value: 6.5, detail: 'First 2.5 → Best 9 (brew 3 of 4)' }));
  it('hole-in-one counts bags (≥4 rated brews) best on their first brew; holder = highest', () => {
    const p = run('holeInOne', [...rated(1, [9, 8, 8, 8]), ...rated(2, [7, 6, 7, 7]), ...rated(3, [5, 8, 8, 8]), ...rated(4, [9, 1])]);
    expect(p).toMatchObject({ value: 2, detail: 'Of 3 bags with 4+ ratings', holder: { label: 'Bag 1' } });
  });
  it('most consistent needs ≥5 rated brews, lowest SD; detail names the mean', () =>
    expect(run('consistent', [...rated(1, [8.5, 8.5, 8.5, 8.5, 8.5]), ...rated(2, [8, 8, 8, 8])]))
      .toMatchObject({ value: 0, detail: '5 brews at 8.50' }));
  it('best day needs ≥3 rated brews that day', () => {
    const d = (date: string, r: number) => brew({ localDate: date, localTime: `${date}T09:00`, rating: r, coffeeId: 1 });
    expect(run('bestDay', [d('2026-08-18', 9), d('2026-08-18', 9), d('2026-08-18', 9), d('2026-08-19', 10)])?.holder.date)
      .toBe('2026-08-18');
  });
  it('most perfect 10s: the bag with the most 10s; ties listed; none → no record', () => {
    expect(run('mostTens', [...rated(1, [10, 9, 10]), ...rated(2, [10, 10]), ...rated(3, [10])]))
      .toMatchObject({ value: 2, holder: { label: 'Bag 1' }, ties: [{ label: 'Bag 2' }] });
    expect(run('mostTens', rated(1, [9, 9.5]))).toBeNull();
  });
  it('Current excludes pre-2026-06-01 ratings', () =>
    expect(run('bestBag', rated(1, [9, 9, 9], '2026-05-01'), BAGS, 'current')).toBeNull());
});

describe('volume', () => {
  it('rolling 24 h windows are not calendar days', () => {
    const t = (lt: string) => brew({ localTime: lt, localDate: lt.slice(0, 10), dose: 20 });
    const brews = [t('2026-03-01T20:00'), t('2026-03-02T08:00'), t('2026-03-02T19:00'), t('2026-03-03T21:00')];
    expect(run('brews24h', brews)?.value).toBe(3);
    expect(run('grams24h', brews)?.value).toBe(60);
  });
  it('marathon = most brews of one bag in one calendar day', () =>
    expect(run('marathon', [...rated(1, [8, 8, 8], '2026-04-15'), ...rated(2, [8, 8], '2026-04-15')])?.value).toBe(3));
  it('night owl skips back-filled brews', () => {
    const late = brew({ localTime: '2026-03-01T23:37', decaf: true });
    const later = brew({ localTime: '2026-03-02T23:59', backfilled: true });
    expect(run('nightOwl', [late, later])?.value).toBe(23 * 60 + 37);
  });
  it('clock records turn over at 04:00: 00:40 is a night owl, not an early bird', () => {
    const at = (lt: string) => brew({ localTime: lt });
    const b = [at('2026-03-01T00:40'), at('2026-03-01T05:10'), at('2026-03-01T23:37')];
    expect(run('earlyBird', b)?.value).toBe(5 * 60 + 10);
    expect(run('nightOwl', b)?.value).toBe(24 * 60 + 40); // shown as 12:40 AM
  });
  it('gear tour = distinct brewers on one bag', () =>
    expect(run('gearTour', ['A - x', 'B - y', 'A - x'].map((m) => brew({ coffeeId: 1, brewer: m })))?.value).toBe(2));
  it('gear tour: no brewer at all (gear hidden) is no record, not 0', () =>
    expect(run('gearTour', [brew({ coffeeId: 1 }), brew({ coffeeId: 1 })])).toBeNull());
  it('gearTour counts the bag\'s brewers by their kind: drippers for pour-overs, brewers when mixed', () => {
    const two = (t2: 'pourover' | 'espresso') => [brew({ coffeeId: 1, brewer: 'A - x', dripper: 'A', brewerType: 'pourover' }), brew({ coffeeId: 1, brewer: 'B - y', dripper: 'B', brewerType: t2 })];
    expect(run('gearTour', two('pourover'))?.detail).toBe('2 drippers');
    expect(run('gearTour', two('espresso'))?.detail).toBe('2 brewing devices');
  });
});

it('empty facts: no records', () => {
  for (const r of RECORDS) expect(pick(r.run({ brews: [], bags: [], ratings: 'all', today: '2026-10-11' }), r.dir)).toBeNull();
});

const CTX: RecordsCtx = { period: { start: null, end: '2026-10-11' }, prev: null, ratings: 'all', size: 1, today: '2026-10-11' };
const tilesOf = (t: ReturnType<typeof recordsTab>) => t.sections.flatMap((s) => s.tiles);
const tileOf = (t: ReturnType<typeof recordsTab>, k: string) => tilesOf(t).find((x) => x.key === k);

describe('freshness and money', () => {
  it('fastest drinking rate = grams / inclusive days; thin bags are skipped', () => {
    const thin = [brew({ coffeeId: 1, dose: 90, localDate: '2026-03-01' })]; // 90 g/day but 1 day and < 100g
    const big = [10, 11, 12].flatMap((d) => [1, 2, 3, 4, 5].map(() => brew({ coffeeId: 2, dose: 16.6, localDate: `2026-03-${d}` })));
    const p = run('drinkRate', [...thin, ...big]);
    expect(p).toMatchObject({ holder: { label: 'Bag 2' }, detail: '249g over 3 days' });
    expect(p?.value).toBeCloseTo(83, 6);
  });
  it('fastest finish only counts finished bags', () => {
    const bags = [bag({ id: 1, name: 'Bag 1', status: 'archive', firstBrew: '2026-03-01', lastBrew: '2026-03-04' }),
      bag({ id: 2, name: 'Bag 2', status: 'open', firstBrew: '2026-03-01', lastBrew: '2026-03-02' })];
    const brews = [brew({ coffeeId: 1, localDate: '2026-03-01' }), brew({ coffeeId: 1, localDate: '2026-03-04' }),
      brew({ coffeeId: 2, localDate: '2026-03-01' }), brew({ coffeeId: 2, localDate: '2026-03-02' })];
    expect(run('fastestFinish', brews, bags)).toMatchObject({ value: 4, holder: { label: 'Bag 1' } });
  });
  it('longest wait to open counts rest days net of freezer', () => {
    const bags = [bag({ id: 1, name: 'Bag 1', purchaseDate: '2026-03-01', firstBrew: '2026-03-15' })];
    expect(run('waitToOpen', [brew({ coffeeId: 1, localDate: '2026-03-15', restDays: 10 })], bags)?.value).toBe(10);
  });
  it('oldest bag waiting is net of freezer days', () => {
    const bags = [bag({ id: 1, name: 'Bag 1', status: 'backlog', purchaseDate: '2026-09-01', frozenStart: '2026-09-02', frozenEnd: '2026-09-22' }),
      bag({ id: 2, name: 'Bag 2', status: 'backlog', purchaseDate: '2026-09-20' })];
    expect(run('oldestWaiting', [], bags)).toMatchObject({ value: 21, holder: { label: 'Bag 2' } });
  });
  it('oldest coffee brewed uses rest days net of freezer; freshest is the min', () => {
    const b = [brew({ restDays: 147 }), brew({ restDays: 20 }), brew({ restDays: null })];
    expect(run('oldestBrewed', b)?.value).toBe(147);
    expect(run('freshestBrew', b)?.value).toBe(20);
  });
  it('money skips cost 0/null and amount null', () => {
    const bags = [bag({ id: 1, name: 'Bag 1', cost: 0, amountG: 250, purchaseDate: '2026-03-01' }),
      bag({ id: 2, name: 'Bag 2', cost: 30, amountG: null, purchaseDate: '2026-03-01' }),
      bag({ id: 3, name: 'Bag 3', cost: 20, amountG: 250, purchaseDate: '2026-03-01' })];
    expect(run('priciestBag', [], bags)).toMatchObject({ holder: { label: 'Bag 3' }, value: 0.08, detail: '$20.00 for 250g' });
  });
  it('best value = mean / $ per 100g, detail names both in $/g', () => {
    const bags = [bag({ id: 1, name: 'Bag 1', cost: 20, amountG: 200 }), bag({ id: 2, name: 'Bag 2', cost: 10, amountG: 100 })];
    const brews = [...rated(1, [8, 8, 8, 8]), ...rated(2, [9, 9, 9, 9])];
    expect(run('bestValue', brews, bags)).toMatchObject({ holder: { label: 'Bag 2' }, value: 0.9, mean: 9, ppg: 0.1, detail: '9.00 at $0.10/g' });
    expect(run('toughValue', brews, bags)).toMatchObject({ holder: { label: 'Bag 1' }, value: 0.8 });
  });
  it('biggest buying month is all-time, by bags', () => {
    expect(RECORDS.find((r) => r.key === 'buyingMonth')!.scope).toBe('alltime');
    const bags = [bag({ id: 1, purchaseDate: '2026-03-02', cost: 10 }), bag({ id: 2, purchaseDate: '2026-03-20', cost: 15 }), bag({ id: 3, purchaseDate: '2026-04-01' })];
    expect(run('buyingMonth', [], bags)).toMatchObject({ value: 2, holder: { label: '2026-03' }, detail: '$25.00 spent' });
  });
  it('roaster records group bags by roaster', () => {
    const bags = [bag({ id: 1, roaster: 'A', cost: 10, purchaseDate: '2026-03-02' }), bag({ id: 2, roaster: 'A', cost: 15, purchaseDate: '2026-03-20' }),
      bag({ id: 3, roaster: 'B', cost: 40, purchaseDate: '2026-03-21' })];
    expect(run('roasterBags', [], bags)).toMatchObject({ value: 2, holder: { label: 'A' }, detail: '$25.00 spent' });
    expect(run('roasterSpend', [], bags)).toMatchObject({ value: 40, holder: { label: 'B' }, detail: '1 bag bought' });
  });
  it('cups: priciest and cheapest, detail = dose at the bag price', () => {
    const bags = [bag({ id: 1, name: 'Bag 1', cost: 25, amountG: 250 })];
    const b = [brew({ costPerBrew: 1.5, dose: 15 }), brew({ costPerBrew: 0.4 })];
    expect(run('priciestCup', b, bags)).toMatchObject({ value: 1.5, detail: '15g at $0.10/g' });
    expect(run('cheapestCup', b, bags)?.value).toBe(0.4);
  });
});

describe('floors and junk', () => {
  it('pour-over ratio floor 1:12 and brew-time floor 60s', () => {
    const b = [brew({ ratio: 6.7 }), brew({ ratio: 15 }), brew({ brewTimeSeconds: 30 }), brew({ brewTimeSeconds: 200 })];
    expect(run('ratioShort', b)?.value).toBe(15);
    expect(run('ratioLong', [brew({ ratio: 16, dose: 15, waterG: 240 })])?.detail).toBe('15g to 240g');
    expect(run('brewTimeShort', b)?.value).toBe(200);
  });
  it('espresso ratio floor 1 and brew-time floor 5s', () => {
    const e = (o: Partial<BrewFact>) => brew({ brewerType: 'espresso', ...o });
    expect(run('ratioShort', [e({ ratio: 0.8 }), e({ ratio: 1 })])?.value).toBe(1);
    expect(run('brewTimeShort', [e({ brewTimeSeconds: 4 }), e({ brewTimeSeconds: 5 })])?.value).toBe(5);
  });
  it('an espresso holder detail starts with the shot summary; pour-over unchanged', () => {
    const e = brew({ brewerType: 'espresso', dose: 18, yieldG: 36.4, ratio: 2.022, brewTimeSeconds: 28 });
    expect(run('doseHeavy', [e])?.detail).toBe('18g → 36.4g (1:2.0) in 28s');
    const withGrind = brew({ ...e, id: 9, grinder: 'Fellow', grind: '3.2' });
    const ex = recordsTab([withGrind], BAGS, CTX).sections.find((x) => x.key === 'extremes')!.tiles;
    expect(ex.find((x) => x.key === 'grindFine:Fellow')!.detail).toBe('18g → 36.4g (1:2.0) in 28s · 3.2');
    expect(run('doseHeavy', [brew({ dose: 15 })])?.detail).toBeUndefined();
    // the shot summary already says dose and water: no "18g to 100g" repeat on a ratio record
    expect(run('ratioLong', [{ ...e, waterG: 100 }])?.detail).toBe('18g → 36.4g (1:2.0) in 28s');
  });
  it('most water counts an espresso yield (volumeG)', () =>
    expect(run('waterMost', [brew({ brewerType: 'espresso', volumeG: 40, yieldG: 40 })])?.value).toBe(40));
  it('soup has no floors', () =>
    expect(run('ratioShort', [brew({ ratio: 6.7, brewerType: 'soup' })])?.value).toBe(6.7));
  it('dose, bloom, water extremes', () => {
    const b = [brew({ dose: 12, bloomSeconds: 20, waterG: 200, volumeG: 200 }), brew({ dose: 25, bloomSeconds: 45, waterG: 400, volumeG: 400 })];
    expect([run('doseHeavy', b)?.value, run('doseLight', b)?.value, run('bloomLong', b)?.value, run('bloomShort', b)?.value,
      run('waterMost', b)?.value]).toEqual([25, 12, 45, 20, 400]);
  });
  it('brew-held records skip brews without a bag', () =>
    expect(run('doseHeavy', [brew({ coffeeId: null, dose: 99 }), brew({ dose: 20 })])?.value).toBe(20));
  it('an unlinked BQ brew can hold a brew record, named and not linked; no bean = excluded', () => {
    const bq = (name: string, roaster: string | null) => ({ name, roaster });
    const r = run('doseHeavy', [brew({ coffeeId: null, dose: 99, brewer: 'V60', bqBean: bq('Loose', 'Acme'), localDate: '2026-09-01' }), brew({ dose: 20 })]);
    expect(r?.holder).toEqual({ label: 'Loose', sub: 'Acme · V60', date: '2026-09-01', unlinked: true });
  });
  it('unlinked brews count for rolling 24 h and the clock records', () => {
    const u = (i: number) => brew({ coffeeId: null, bqBean: { name: 'Loose', roaster: null }, localTime: `2026-09-15T0${5 + i}:10` });
    expect(run('brews24h', [u(0), u(1), u(2)])).toMatchObject({ value: 3, holder: { label: 'Loose', unlinked: true } });
    expect(run('earlyBird', [u(0)])).toMatchObject({ value: 5 * 60 + 10, holder: { label: 'Loose', unlinked: true } });
    expect(run('brews24h', [brew({ coffeeId: null, localTime: '2026-09-15T05:10' })])).toBeNull();
  });
  it('bags in a day skips a day with no linked bag', () =>
    expect(run('bagsInDay', [brew({ coffeeId: null, bqBean: { name: 'Loose', roaster: null } })])).toBeNull());
  it('top brews include an unlinked one', () => {
    const t = recordsTab([...rated(1, Array(10).fill(5)), brew({ coffeeId: null, rating: 9, localDate: '2026-07-02', localTime: '2026-07-02T09:00', bqBean: { name: 'Loose', roaster: null } })], BAGS, CTX);
    expect(t.topBrews[0]).toMatchObject({ rating: 9, holder: { label: 'Loose', unlinked: true } });
    expect(t.topBrews[0].holder.href).toBeUndefined();
  });
  it('grind extremes per grinder, malformed skipped', () => {
    const t = recordsTab([brew({ grinder: 'A4Z', grind: '2.4.1' }), brew({ grinder: 'A4Z', grind: '1..5.0' }),
      brew({ grinder: 'A4Z', grind: '3.2' }), brew({ grinder: 'ZP6', grind: '5.5' })], BAGS, CTX);
    const ex = t.sections.find((s) => s.key === 'extremes')!.tiles;
    expect(ex.map((x) => x.key)).toEqual(expect.arrayContaining(['grindFine:A4Z', 'grindCoarse:A4Z', 'grindFine:ZP6']));
    expect(ex.find((x) => x.key === 'grindFine:A4Z')!.detail).toBe('2.4.1');
    expect(ex.find((x) => x.key === 'grindCoarse:A4Z')!.detail).toBe('3.2');
  });
});

describe('gentle', () => {
  it('lowest-rated bag, biggest drop, least consistent, slowest to peak', () => {
    const b = [...rated(1, [8, 4, 6, 9, 5]), ...rated(2, [7, 7, 7])];
    expect(run('lowestBag', b)?.holder.label).toBe('Bag 1');
    expect(run('lowestBag', b)?.value).toBeCloseTo(6.4, 9);
    expect(run('biggestDip', b)).toMatchObject({ value: 4, detail: '8 → 4' });
    expect(run('wildest', b)).toMatchObject({ holder: { label: 'Bag 1' }, detail: 'Ratings ranged 4–9 over 5 brews' });
    expect(run('slowestPeak', b)).toMatchObject({ value: 4, detail: 'Best brew was #4 of 5' });
  });
  it('toughest day is the lowest day with 3+ rated brews', () => {
    const d = (date: string, r: number) => brew({ localDate: date, localTime: `${date}T09:00`, rating: r });
    expect(run('toughDay', [d('2026-08-18', 9), d('2026-08-18', 9), d('2026-08-18', 9), d('2026-08-19', 4), d('2026-08-19', 4), d('2026-08-19', 4)])?.holder.date)
      .toBe('2026-08-19');
  });
  it('least favorite roaster needs 3+ bags', () => {
    const mk = (roaster: string, ids: number[], r: number) => ids.flatMap((id) => rated(id, [r, r, r, r]).map((b) => ({ ...b, roaster })));
    const brews = [...mk('A', [1, 2, 3], 5), ...mk('B', [4, 5], 3), ...mk('C', [6, 7, 8], 9)];
    const bags = [1, 2, 3, 4, 5, 6, 7, 8].map((id) => bag({ id, name: `Bag ${id}` }));
    // Your average = mean of bag means, 6; every bag 4 brews, weight 4/6, so A's 3 bags weigh 2: adjusted
    // (2×5 + 5×6) / (2 + 5) = 5.714 → −0.286 (ranked), raw 5 → −1 (shown).
    expect(run('leastRoaster', brews, bags)).toMatchObject({ value: expect.closeTo(-2 / 7), mean: -1, holder: { label: 'A' } });
    expect(run('leastRoaster', mk('A', [1, 2, 3], 5), bags)).toBeNull(); // one group is the average
  });
});

describe('variety and producer records', () => {
  type F = 'variety' | 'producer';
  const ids = (from: number, n: number) => Array.from({ length: n }, (_, i) => from + i);
  // Each bag: 4 rated brews of `r`, on its own date (the day number), carrying the field value.
  const mk = (f: F, v: string, bagIds: number[], r: number, day = '01') =>
    bagIds.flatMap((id) => rated(id, [r, r, r, r], `2026-07-${day}`).map((b) => ({ ...b, [f]: v })));
  const bagsOf = (n: number) => ids(1, n).map((id) => bag({ id, name: `Bag ${id}` }));
  const rich = [...mk('variety', 'Gesha', ids(1, 3), 9), ...mk('variety', 'Bourbon', ids(4, 3), 5, '10'), ...mk('variety', 'Typica', ids(7, 3), 7)];
  const richBags = bagsOf(10);

  it('favorite and least variety: same candidates, max and min', () => {
    const fav = run('favoriteVariety', rich, richBags)!, low = run('leastVariety', rich, richBags)!;
    expect(fav.holder.label).toBe('Gesha');
    expect(low.holder.label).toBe('Bourbon');
    expect(fav.value).toBeGreaterThan(0);
    expect(low.value).toBeLessThan(0);
    expect(run('favoriteProducer', rich.map((b) => ({ ...b, producer: b.variety })), richBags)!.holder.label).toBe('Gesha');
  });
  it('favorite and least producer/variety are the linked board\u2019s first row (default Score, and Lowest first)', () => {
    // A: 3 bags of 4 brews at 9 (12 brews: adjusted pulls it toward your average); B: 3 bags of 10 brews at 8.8; C: lowest.
    const ten = (f: F, v: string, bagIds: number[], r: number) => bagIds.flatMap((id) => rated(id, Array(10).fill(r)).map((b) => ({ ...b, [f]: v })));
    for (const f of ['variety', 'producer'] as const) {
      const brews = [...mk(f, 'A', ids(1, 3), 9), ...ten(f, 'B', ids(4, 3), 8.8), ...mk(f, 'C', ids(7, 3), 4)];
      const board = f === 'variety' ? 'varieties' : 'producers';
      const rows = (avg: 'min3' | 'adjusted') => leaderboard(brews, bagsOf(10), { start: null, end: '2026-10-11' }, board, 'rating', 'all', avg);
      expect(rows('adjusted')[0].label, 'fixture tells the Scores apart').not.toBe(rows('min3')[0].label);
      expect(run(f === 'variety' ? 'favoriteVariety' : 'favoriteProducer', brews, bagsOf(10))!.holder.label).toBe(rows('min3')[0].label);
      expect(run(f === 'variety' ? 'leastVariety' : 'leastProducer', brews, bagsOf(10))!.holder.label).toBe(lowFirst(board, rows('min3'))[0].label);
    }
  });
  const oneGroup = mk('producer', 'Solo', ids(1, 3), 8);
  it('one qualifying group decides nothing', () => {
    expect(run('favoriteProducer', oneGroup, bagsOf(3))).toBeNull();
    expect(run('mostProducer', oneGroup, bagsOf(3))).toBeNull();
  });
  it('leastBrewedProducer: fewest grams among groups with ≥ 2 bags', () => {
    const dose = (bs: BrewFact[], d: number) => bs.map((b) => ({ ...b, dose: d }));
    const brews = [...dose(mk('producer', 'One', [1], 8), 1), ...dose(mk('producer', 'Two', [2, 3], 8), 10), ...dose(mk('producer', 'Three', [4, 5, 6], 8), 20)];
    expect(run('leastBrewedProducer', brews, bagsOf(6))).toMatchObject({ holder: { label: 'Two' }, value: 80, detail: '2 bags' });
    expect(run('mostProducer', brews, bagsOf(6))).toMatchObject({ holder: { label: 'Three' } });
  });
  it('a multi-variety brew dates both groups', () => {
    const blend = rated(10, [5], '2026-09-20').map((b) => ({ ...b, variety: 'Bourbon, Gesha' }));
    expect(run('leastVariety', [...rich, ...blend], richBags)!.holder.date).toBe('2026-09-20');
    expect(run('favoriteVariety', [...rich, ...blend], richBags)!.holder.date).toBe('2026-09-20');
  });
  it('volume records follow a narrow Period', () => {
    const dosed = rich.map((b) => ({ ...b, dose: b.variety === 'Bourbon' ? 50 : 10 }));
    const at = (end: string) => tileOf(recordsTab(dosed, richBags, { ...CTX, period: { start: '2026-07-01', end } }), 'mostVariety')!.holder.label;
    expect(at('2026-07-31')).toBe('Bourbon');
    expect(at('2026-07-05')).toBe('Gesha'); // Bourbon is brewed on the 10th
  });
  it('leastBrewed carries no rating mode', () => {
    expect(RECORDS.find((r) => r.key === 'leastBrewedVariety')!.rating).toBeUndefined();
    expect(RECORDS.find((r) => r.key === 'leastVariety')!.rating).toBe(true);
  });
  it('holder links to the board: rank set, low for the least ones', () => {
    expect(run('leastVariety', rich, richBags)!.holder.href).toBe('/stats?tab=leaderboards&rank=rating&low=varieties&chart=leaderboard-varieties#leaderboard-varieties');
    const prod = rich.map((b) => ({ ...b, producer: b.variety }));
    expect(run('mostProducer', prod, richBags)!.holder.href).toBe('/stats?tab=leaderboards&rank=grams&chart=leaderboard-producers#leaderboard-producers');
  });
});

describe('recordsTab', () => {
  const at = (id: number, date: string, ratings: number[]) => rated(id, ratings, date);
  const history = [...at(3, '2026-01-10', [10, 10, 10, 10]), ...at(2, '2026-02-10', [8, 8, 8, 8]), ...at(1, '2026-03-05', [9, 9, 9, 9])];
  const march = { start: '2026-03-01', end: '2026-03-31' };
  it('allTime is null when the period holder is the all-time record', () => {
    const t = recordsTab(history, BAGS, CTX);
    expect(tileOf(t, 'bestBag')).toMatchObject({ value: 10, holder: { label: 'Bag 3' }, allTime: null });
  });
  it('allTime holds the all-time record otherwise; was = compare holder', () => {
    const t = recordsTab(history, BAGS, { ...CTX, period: march, prev: { start: '2026-02-01', end: '2026-02-28' } });
    const tile = tileOf(t, 'bestBag')!;
    expect(tile).toMatchObject({ value: 9, holder: { label: 'Bag 1' } });
    expect(tile.allTime).toMatchObject({ value: 10, holder: { label: 'Bag 3' } });
    expect(tile.was).toMatchObject({ value: 8, holder: { label: 'Bag 2' } });
  });
  it('all-time records ignore the period', () => {
    const bags = [bag({ id: 1, purchaseDate: '2026-01-02', cost: 20, amountG: 250 }), bag({ id: 2, purchaseDate: '2026-01-20' })];
    const t = recordsTab([], bags, { ...CTX, period: march });
    expect(tileOf(t, 'buyingMonth')).toMatchObject({ value: 2, scope: 'alltime', allTime: null });
    expect(tileOf(t, 'roasterBags')).toBeUndefined(); // bought outside March
    expect(tileOf(t, 'priciestBag')).toBeUndefined();
  });
  it('people split divides perDay records only', () => {
    const MARATHON = 6, MOST_BREWED = 8;
    const MANY = [...rated(1, Array(MARATHON).fill(8), '2026-04-01'), ...rated(1, [8, 8], '2026-04-02')];
    const t = recordsTab(MANY, BAGS, { ...CTX, size: 2 });
    expect(tileOf(t, 'marathon')!.value).toBe(MARATHON / 2);
    expect(tileOf(t, 'mostBrewedBag')!.value).toBe(MOST_BREWED);
  });
  it('brew extremes read the picked brew group with 2+ (default: most brews); one group keeps today\'s tiles; pooled ones stay pooled', () => {
    const one = [brew({ coffeeId: 1, dose: 15, localTime: '2026-09-15T08:00' })];
    expect(recordsTab(one, BAGS, CTX).sections.flatMap((x) => x.tiles).filter((x) => x.key.startsWith('dose')).map((x) => [x.key, x.group])).toEqual([['doseHeavy', undefined], ['doseLight', undefined]]);
    const shot = (o: Partial<BrewFact>) => brew({ coffeeId: 2, brewerType: 'espresso', localTime: '2026-09-15T09:00', ...o });
    const mixed = [...one, shot({ dose: 18, volumeG: 40, grinder: 'A4Z', grind: '1.2.0' }), shot({ dose: 19, grinder: 'A4Z', grind: '1.1.0' })];
    const tiles = (group?: 'filter' | 'espresso') => recordsTab(mixed, BAGS, { ...CTX, group }).sections.flatMap((x) => x.tiles);
    const keys = tiles('espresso').map((x) => x.key);
    expect(keys).toEqual(expect.arrayContaining(['doseHeavy', 'doseLight', 'waterMost', 'grindFine:A4Z']));
    expect(keys.some((k) => k.includes('@'))).toBe(false);
    expect(tiles('espresso').find((x) => x.key === 'doseHeavy')).toMatchObject({ value: 19, group: 'espresso' });
    expect(tiles('filter').find((x) => x.key === 'doseHeavy')).toMatchObject({ value: 15, group: 'filter' });
    expect(tiles('filter').some((x) => x.key.startsWith('grind'))).toBe(false); // filter has no grind values: no empty tile
    expect(tiles().find((x) => x.key === 'doseHeavy')!.group).toBe('espresso'); // most brews
    expect(tiles('espresso').find((x) => x.key === 'waterMost')!.group).toBeUndefined();
  });
  it('brew groups are read from the period: a group only outside it leaves the extremes pooled', () => {
    const march = { start: '2026-03-01', end: '2026-03-31' };
    const mixed = [brew({ coffeeId: 1, dose: 15, localDate: '2026-03-05', localTime: '2026-03-05T08:00' }),
      brew({ coffeeId: 2, brewerType: 'espresso', dose: 18, localDate: '2026-01-05', localTime: '2026-01-05T08:00' })];
    const t = recordsTab(mixed, BAGS, { ...CTX, period: march, group: 'espresso' }).sections.flatMap((x) => x.tiles).filter((x) => x.key === 'doseHeavy');
    expect(t.map((x) => [x.value, x.group])).toEqual([[15, undefined]]);
  });
  it('topBrews <= 50 best first; perfectTens = bags with a 10, with counts', () => {
    const r = [10, 9.5, 9, 10, 9, 9.5, 9, 9, 10, 9, 9, 9.5, ...Array(48).fill(8)];
    const t = recordsTab(r.map((rating, i) => brew({ coffeeId: 1, rating, localDate: `2026-05-${String(i + 1).padStart(2, '0')}` })), BAGS, CTX);
    expect(t.topBrews.map((x) => x.rating)).toEqual([10, 10, 10, 9.5, 9.5, 9.5, 9, 9, 9, 9, 9, 9, ...Array(38).fill(8)]);
    expect(t.perfectTens).toMatchObject([{ holder: { label: 'Bag 1' }, count: 3 }]);
  });
  it('topBrews needs 10 counted rated brews', () => {
    const top = (n: number) => recordsTab(Array.from({ length: n }, (_, i) => brew({ coffeeId: 1, rating: 8, localDate: `2026-05-${String(i + 1).padStart(2, '0')}` })), BAGS, CTX).topBrews;
    expect(top(9)).toEqual([]);
    expect(top(10)).toHaveLength(10);
  });
  describe('taste ties', () => {
    const TB = [bag({ id: 1, name: 'Zeta', roaster: 'Hi' }), bag({ id: 2, name: 'Alpha', roaster: 'Lo' }),
                bag({ id: 3, name: 'beta', roaster: 'Lo' })];
    const of = (id: number, ratings: number[], date: string) =>
      rated(id, ratings, date).map((b) => ({ ...b, roaster: TB.find((x) => x.id === id)!.roaster }));
    // 4 brews a bag: the roaster mean is the Roasters board's, which counts full bags only.
    it('go to the higher-rated roaster, despite a later date', () => {
      const t = recordsTab([...of(2, [10, 6, 6, 6], '2026-07-01'), ...of(1, [10, 9, 9, 9], '2026-08-01')], TB, CTX);
      expect(tileOf(t, 'mostTens')).toMatchObject({ value: 1, holder: { label: 'Zeta' }, ties: [{ label: 'Alpha' }] });
    });
    it('equal roaster means fall back to a–z, ignoring case', () => {
      const t = recordsTab([...of(3, [10, 8, 8, 8], '2026-07-01'), ...of(2, [10, 8, 8, 8], '2026-08-01')], TB, CTX);
      expect(tileOf(t, 'mostTens')).toMatchObject({ holder: { label: 'Alpha' }, ties: [{ label: 'beta' }] });
    });
    it('other records keep earliest-first', () => {
      const t = recordsTab([...of(1, [6, 6], '2026-07-01'), ...of(2, [10, 10], '2026-08-01')], TB, CTX);
      expect(tileOf(t, 'mostBrewedBag')).toMatchObject({ value: 2, holder: { label: 'Zeta' }, ties: [{ label: 'Alpha' }] });
    });
  });
  it('has no brewer switch; sections in order, empty omitted', () => {
    const t = recordsTab([brew({ brewerType: 'soup', dose: 10 }), brew({ brewerType: 'pourover', dose: 12 })], BAGS, CTX);
    expect(t).not.toHaveProperty('brewerTypes');
    expect(t.sections.map((s) => s.key)).toEqual(['volume', 'extremes']);
  });
  it('topCoffees: bags with 4+ rated brews by mean, best first', () => {
    const t = recordsTab([...rated(1, [8, 8, 8, 8]), ...rated(2, [9, 9, 9, 9, 9]), ...rated(3, [10, 10, 10])], BAGS, CTX);
    expect(t.topCoffees).toMatchObject([{ mean: 9, brews: 5, holder: { label: 'Bag 2' } }, { mean: 8, brews: 4, holder: { label: 'Bag 1' } }]);
  });
  it('coversAll when the period spans the first to the last brew', () => {
    const b = [brew({ localDate: '2026-09-01', dose: 10 })];
    expect(recordsTab(b, BAGS, { ...CTX, period: { start: '2026-08-01', end: '2026-10-11' } }).coversAll).toBe(true);
    expect(recordsTab(b, BAGS, { ...CTX, period: { start: '2026-09-02', end: '2026-10-11' } }).coversAll).toBe(false);
    expect(recordsTab(b, BAGS, CTX).coversAll).toBe(true);
    // A window ending before the last brew (a past year) doesn't cover it all.
    const later = [...b, brew({ localDate: '2026-10-01', dose: 10 })];
    expect(recordsTab(later, BAGS, { ...CTX, period: { start: '2026-08-01', end: '2026-09-01' } }).coversAll).toBe(false);
    expect(recordsTab(later, BAGS, { ...CTX, period: { start: '2026-08-01', end: '2026-10-01' } }).coversAll).toBe(true);
  });
});

it('every record detail reads as a sentence: no lowercase first letter', () => {
  const bags = [1, 2, 3, 4].map((id) => bag({
    id, name: `Bag ${id}`, roaster: id < 3 ? 'A' : 'B', cost: 20 + id, amountG: 250, purchaseDate: '2026-03-01',
    status: id === 4 ? 'backlog' : 'archive', firstBrew: id === 4 ? null : '2026-03-02', lastBrew: id === 4 ? null : '2026-03-05'
  }));
  const brews = [1, 2, 3].flatMap((id) => [10, 6, 9, 4, 10, 8].map((rating, i) => brew({
    coffeeId: id, rating, localDate: `2026-03-0${2 + (i % 4)}`, localTime: `2026-03-0${2 + (i % 4)}T0${i}:1${id}`,
    dose: 15 + i, waterG: 250, ratio: 250 / (15 + i), restDays: 10 + i, costPerBrew: 1 + i / 10,
    brewTimeSeconds: 120 + i, bloomSeconds: 30 + i, brewer: `D${i} - F`, dripper: `D${i}`, water: 'RO', roaster: id < 3 ? 'A' : 'B'
  })));
  const lower = RECORDS.flatMap((r) => {
    const p = pick(r.run({ brews, bags, ratings: 'all', today: '2026-10-11' }), r.dir);
    return p?.detail && /^[a-z]/.test(p.detail) ? [`${r.key}: ${p.detail}`] : [];
  });
  expect(lower).toEqual([]);
});

describe('once dialed (F4)', () => {
  it('dial-in records read the unscored brews; the others the scored ones', () => {
    const raw = rated(1, [5, 6, 8, 8, 8, 8]);
    const scored = raw.map((b, i) => (i < 2 ? { ...b, rating: null } : b));
    const t = recordsTab(scored, BAGS, { ...CTX, unscored: raw });
    expect(tileOf(t, 'climb')?.value).toBe(3);
    expect(tileOf(t, 'dialJump')?.value).toBe(2);
    expect(tileOf(t, 'bestBag')?.value).toBe(8); // scored: the dial-in 5 and 6 are gone
    expect(tileOf(recordsTab(scored, BAGS, CTX), 'climb')).toBeUndefined();
    expect(tileOf(t, 'bestBagDialed')?.value).toBe(8); // best half of every brew: [8,8,8] either way
    expect(tileOf(recordsTab(scored, BAGS, { ...CTX, unscored: raw }), 'bestBagDialed')?.value).toBe(tileOf(recordsTab(raw, BAGS, CTX), 'bestBagDialed')?.value);
  });
});

describe('topCoffees like line', () => {
  it('names the like group and the gap', () => {
    const light = (id: number, r: number[]) => rated(id, r).map((b) => ({ ...b, roastLevel: 'Light', ...roastOf('Light') }));
    const rows = [light(1, [9, 9, 9, 9]), light(2, [8, 8, 8, 8]), light(3, [8, 8, 8, 8]), light(4, [7, 7, 7, 7])].flat();
    const l = recordsTab(rows, BAGS, CTX).topCoffees[0].like!;
    expect(l.label).toBe('Washed Light coffees');
    expect(l.gap).toBeCloseTo(4 / 3);
  });
});

describe('whole records', () => {
  const bags = [bag({ id: 1, name: 'Bag 1', slug: 'bag-1', purchaseDate: '2026-06-01', cost: 20, amountG: 250, firstBrew: '2026-07-01', lastBrew: '2026-07-05' })];
  const first = brew({ id: 1, coffeeId: 1, localDate: '2026-07-01', localTime: '2026-07-01T09:00', dripper: 'Origami', restDays: 10 });
  const later = brew({ id: 2, coffeeId: 1, localDate: '2026-07-05', localTime: '2026-07-05T09:00', dripper: 'V60', restDays: 14 });
  const wholeTile = (t: ReturnType<typeof recordsTab>, k: string) => tileOf(t, k);
  it('are flagged; brew-level records are not', () => {
    const t = recordsTab([first, later], bags, CTX);
    expect(wholeTile(t, 'priciestBag')).toMatchObject({ whole: true });
    expect(wholeTile(t, 'doseHeavy') ?? wholeTile(t, 'mostBrewedBag')).toMatchObject({ whole: false });
  });
  it('a brew-reading whole record ignores the brew filter', () => {
    const everything = wholeTile(recordsTab([first, later], bags, CTX), 'waitToOpen');
    expect(everything).toMatchObject({ value: 10 });
    // Dripper V60 leaves only the later brew; fed `whole`, the record is unchanged.
    expect(wholeTile(recordsTab([later], bags, { ...CTX, whole: [first, later] }), 'waitToOpen')).toEqual(everything);
    expect(wholeTile(recordsTab([later], bags, CTX), 'waitToOpen')).toBeUndefined();
  });
});

describe('dial-in records under a brew filter keep each bag\'s true order', () => {
  // Bag 1: two Origami brews (5, 6), then six V60 (9, 8, 8, 8, 8, 8). With dripper=V60 only the V60 brews remain.
  const whole = rated(1, [5, 6, 9, 8, 8, 8, 8, 8]).map((b, i) => ({ ...b, brewIndex: i + 1, dripper: i < 2 ? 'Origami' : 'V60' }));
  const v60 = whole.filter((b) => b.dripper === 'V60');
  const tabOf = (key: string) => tileOf(recordsTab(v60, BAGS, { ...CTX, unscored: v60, wholeUnscored: whole, whole }), key);
  it('best on first brew: the bag\'s real brew #1 must match', () => expect(tabOf('holeInOne')).toBeUndefined());
  it('climb needs the real first brew; slowest to peak names the real position', () => {
    expect(tabOf('climb')).toBeUndefined();
    expect(tabOf('slowestPeak')).toMatchObject({ value: 3, detail: 'Best brew was #3 of 8' });
  });
  it('unfiltered is unchanged', () => {
    const t = recordsTab(whole, BAGS, { ...CTX, unscored: whole });
    expect(tileOf(t, 'slowestPeak')).toMatchObject({ value: 3, detail: 'Best brew was #3 of 8' });
    expect(tileOf(t, 'climb')).toMatchObject({ value: 4, detail: 'First 5 → Best 9 (brew 3 of 8)' });
  });
});

describe('grind extremes on burr sets (#189)', () => {
  const tiles = (bs: BrewFact[]) => recordsTab(bs, BAGS, CTX).sections.find((s) => s.key === 'extremes')!.tiles.filter((t) => t.key.startsWith('grind'));
  it('a period holding only one of the two sets still names it', () => {
    const t = tiles([
      brew({ grinder: 'Mill', grindOn: 'Mill, Alpha', grind: '2.0', localDate: '2026-09-01' }),
      brew({ grinder: 'Mill', grindOn: 'Mill, Beta', grind: '8.0', localDate: '2026-12-01' })]); // after CTX's period
    expect(t.map((x) => [x.key, x.label])).toEqual([['grindFine:Mill, Alpha', 'Finest grind · Mill, Alpha'], ['grindCoarse:Mill, Alpha', 'Coarsest grind · Mill, Alpha']]);
  });
  it('one pair per grinder and set, a grinder\'s sets together; two-set and grinderless brews in none', () => {
    const t = tiles([
      brew({ grinder: 'Mill', grindOn: 'Mill, Alpha', grind: '2.0' }), brew({ grinder: 'ZP6', grindOn: 'ZP6', grind: '5.5' }),
      brew({ grinder: 'Mill', grindOn: 'Mill, Beta', grind: '8.0' }), brew({ grinder: 'Mill', grindOn: null, grind: '0.5' }),
      brew({ grinder: null, grindOn: null, grind: '0.1' }), brew({ grinder: 'Mill', grindOn: 'Mill, Alpha', grind: '3.0' })]);
    expect(t.map((x) => x.key)).toEqual(['Mill, Alpha', 'Mill, Beta', 'ZP6'].flatMap((n) => [`grindFine:${n}`, `grindCoarse:${n}`]));
    expect(t.map((x) => x.detail)).toEqual(['2.0', '3.0', '8.0', '8.0', '5.5', '5.5']);
    expect(t[0].label).toBe('Finest grind · Mill, Alpha');
  });
});
