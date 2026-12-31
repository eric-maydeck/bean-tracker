import { saveGrinderBurrs } from '#lib/server/burrs.ts';
import { describe, it, expect, vi } from 'vitest';

// Own in-memory DB for this file (getDb is a per-account connection).

import { getDb, setHouseholdSize, setDefaultCaffeine } from '#lib/server/db.ts';
import { createCoffee } from '#lib/server/coffees.ts';
import { localToday, periodBounds, previousPeriod, addDays, daysBetween, trackedDays, comparePeriod, type Period } from '#lib/server/insights/time.ts';
import { setBrewingZone } from '#lib/localDate.ts';
import { loadFacts } from '#lib/server/insights/facts.ts';
import { trophyCase, gearArchive } from '#lib/server/insights/trophies.ts';
import { saveGearDetails } from '#lib/server/gearDetails.ts';
import { load } from './+page.server';
import { setBrewerType } from '#lib/server/brewGear.ts';
import type { BrewerType } from '#lib/insightsUrl.ts';
import { setCostHiding } from '#lib/server/costHiding.ts';
import { hasRecaps } from '#lib/server/recaps/recap.ts';
import { seedBrewers } from '#lib/server/recaps/testFixtures.ts';
import { freezeIds } from '#lib/server/recaps/store.ts';
import { SECTIONS } from '#lib/server/visibility.ts';
import { TABS } from '#lib/insightsUrl.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = (q = '', locals: object = { target: { visible: new Set(SECTIONS) } }) => load({ url: new URL(`http://localhost/stats${q}`), params: { username: 'tester' }, locals } as never) as any;

// Dates come from today, so the tests never age out of their periods.
getDb(); // boots the empty :memory: DB (which pins the process to UTC) before today is read
setBrewingZone('America/Denver');
const today = localToday();

// Each test seeds its own rows: one bag, linked bean, then [date, grams] brews.
function seed(brews: [string, number][]) {
  const db = getDb();
  db.exec('DELETE FROM beanconqueror_brews; DELETE FROM beanconqueror_beans; DELETE FROM coffees;');
  const { id } = createCoffee(db, {
    roaster: 'R', coffee_name: 'C', origin: null, roast_level: null, processing: 'Washed', amount_g: 250, cost: 25,
    roast_date: today, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null
  });
  db.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES ('b1', 'C', ?, ?)`).run(today, id);
  const ins = db.prepare(
    `INSERT INTO beanconqueror_brews (bc_created_at, bean_id, ground_coffee_g, rating, imported_at)
     VALUES (?, 'b1', ?, 8, ?)`
  );
  brews.forEach(([d, g], i) => ins.run(`${d}T15:00:0${i}.000Z`, g, today));
}

describe('/stats load', () => {
  it('renders an empty database: zero tiles, this year on offer', () => {
    const d = run();
    expect(d.explicit).toEqual({});
    expect(d.tiles).toMatchObject({ brews: 0, grams: 0, spend: 0, avgRating: null, costPerBrew: null, brewsPerDay: null });
    expect(d.years).toEqual([Number(today.slice(0, 4))]);
    expect(d.deltas).toBeNull();
    expect(d.scaled).toBe(false);
    expect(d.compareMenus['12m']).toEqual([
      { label: 'Same length', options: [{ value: '1', label: 'Previous 12 months' }, { value: '2', label: '2 years ago' }] }
    ]);
    expect(d.customDefault).toEqual({ start: today, end: today });
    expect(d.tileKinds.brews).toBe('total');
  });

  it('tab=recaps with no recap to show still loads (an empty state), and the tab flag is off', () => {
    expect(hasRecaps(getDb(), today, false)).toBe(false); // the root layout's recapsTab
    expect(run('?tab=recaps&range=all')).toMatchObject({ recaps: [], explicit: { tab: 'recaps' } });
  });

  it('public tab=recaps: an open year shows; a Period that misses it is an empty list with the tab still on', () => {
    seed([['2020-05-01', 15]]);
    expect(hasRecaps(getDb(), today, false)).toBe(true);
    expect(run('?tab=recaps&range=all')).toMatchObject({ recaps: [{ year: 2020, preview: false }] });
    expect(run('?tab=recaps&range=2024-01-01..2024-02-01')).toMatchObject({ recaps: [] });
    const hidden = load({ url: new URL('http://localhost/stats?tab=recaps&range=all'), params: { username: 'tester' }, locals: { target: { visible: new Set(['stats']) } } } as never) as any;
    expect(hidden.recaps, 'recaps hidden: the Stats tab carries no recap data').toBeNull();
  });

  it('reads the URL and counts the period', () => {
    seed([[today, 15]]);
    const d = run('?range=ALL&ratings=all');
    expect(d.explicit).toMatchObject({ range: 'all', ratings: 'all' });
    expect(d.tiles).toMatchObject({ brews: 1, grams: 15, spend: 25, avgRating: null, rated: 1, avgDose: 15, brewsPerDay: 1 });
    expect(d.period.start).toBeNull();
    expect(d.compareMenus.all).toEqual([]);
  });

  it('all time has nothing to compare to', () => {
    const d = run('?range=all&compare=1');
    expect(d.explicit.compare).toBeUndefined();
    expect(d.previousPeriod).toBeNull();
    expect(d.deltas).toBeNull();
  });

  const p12 = periodBounds('12m', today);
  const prev1 = previousPeriod('12m', p12, 1)!;
  const prev2 = previousPeriod('12m', p12, 2)!;

  it('compare=1 fills deltas against the previous 12 months', () => {
    // One 15 g brew now; two 10 g brews in the previous 12 months.
    seed([[today, 15], [prev1.end, 10], [prev1.start!, 10], [prev2.end, 20]]);
    const d = run('?range=12m&compare=1');
    expect(d.previousPeriod).toEqual(prev1);
    expect(d.deltas.brews.base).toBe(2);
    expect(d.deltas.brews.abs).toBe(1 - 2);
    expect(d.deltas.grams.abs).toBe(15 - 20);
  });

  it('groupAvgs: per brew group when the period holds several; groupAvgsPrev with compare', () => {
    seed([[today, 15], [today, 18], [prev1.end, 10], [prev1.end, 16]]);
    const db = getDb();
    db.prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('em', 'Espresso M', 'ESPRESSO', ?)`).run(today);
    db.exec(`UPDATE beanconqueror_brews SET preparation_id = 'em' WHERE ground_coffee_g IN (18, 16)`);
    type Row = { group: string; avgDose: number };
    const d = run('?range=12m&compare=1');
    expect(d.groupAvgs.map((r: Row) => [r.group, r.avgDose]).sort()).toEqual([['espresso', 18], ['filter', 15]]);
    expect(d.groupAvgsPrev.map((r: Row) => [r.group, r.avgDose]).sort()).toEqual([['espresso', 16], ['filter', 10]]);
    expect(run('?range=12m').groupAvgsPrev).toBeNull();
    db.exec(`UPDATE beanconqueror_brews SET preparation_id = NULL`);
    expect(run('?range=12m&compare=1').groupAvgs).toBeNull(); // one group: the tiles say it
  });

  it('compare=2 reaches two periods back', () => {
    seed([[today, 15], [prev1.end, 10], [prev2.end, 20], [prev2.start!, 20]]);
    const d = run('?range=12m&compare=2');
    expect(d.explicit.compare).toBe(2);
    expect(d.previousPeriod).toEqual(prev2);
    expect(d.deltas.brews.abs).toBe(1 - 2);
    expect(d.deltas.grams.abs).toBe(15 - 40);
  });

  it('people=person divides totals and brews per day by the household size, deltas too', () => {
    seed([[today, 15], [prev1.end, 10], [prev1.start!, 10], [prev2.end, 20]]);
    const h = run('?range=12m&compare=1');
    const p = run('?range=12m&compare=1&people=person');
    expect(p.explicit.people).toBe('person');
    expect(p.householdSize).toBe(2);
    expect(p.tiles).toMatchObject({
      brews: h.tiles.brews / 2, grams: h.tiles.grams / 2, spend: h.tiles.spend / 2, rated: h.tiles.rated / 2,
      brewsPerDay: h.tiles.brewsPerDay / 2, avgDose: h.tiles.avgDose, avgRating: h.tiles.avgRating
    });
    expect(p.deltas.brews).toEqual({ abs: h.deltas.brews.abs / 2, pct: h.deltas.brews.pct, base: h.deltas.brews.base / 2 });
    expect(p.deltas.avgDose).toEqual(h.deltas.avgDose);
  });

  it('a household of one ignores people=person', () => {
    setHouseholdSize(getDb(), 1);
    try {
      seed([[today, 15]]);
      const d = run('?people=person');
      expect(d.householdSize).toBe(1);
      expect(d.explicit.people).toBeUndefined();
      expect(d.tiles.brews).toBe(1);
    } finally {
      setHouseholdSize(getDb(), 2);
    }
  });

  it('a same-length window partly before tracking is paced', () => {
    seed([[today, 15], [prev1.end, 10]]); // tracking began on the previous window's last day
    const d = run('?range=12m&compare=1');
    expect(d.scaled).toBe(true);
    // 1 brew in 1 tracked day → that pace over the period's days.
    expect(d.deltas.brews.base).toBe(trackedDays(p12, prev1.end, today));
    expect(d.deltas.avgDose).toEqual({ abs: 5, pct: 50, base: 10 });
  });

  it('a fully tracked same-length compare keeps raw totals even when the calendar lengths differ', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-10-10T18:00:00Z'));
      const now = localToday();
      const c = periodBounds('3m', now);
      const pv = previousPeriod('3m', c, 1)!;
      // 92 days (Jul 11-Oct 10) vs 91 (Apr 11-Jul 10): pinned so this can't pass vacuously.
      expect(daysBetween(c.start!, c.end)).not.toBe(daysBetween(pv.start!, pv.end));
      seed([[now, 15], [pv.start!, 10], [pv.end, 10]]);
      const d = run('?range=3m&compare=1');
      expect(d.scaled).toBe(false);
      expect(d.deltas.brews.base).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a calendar year still in progress is paced', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-10-10T18:00:00Z'));
      const now = localToday();
      const y = Number(now.slice(0, 4));
      seed([[now, 15], [`${y - 1}-01-01`, 10], [`${y - 1}-12-31`, 10]]);
      const d = run(`?range=${y}&compare=1`);
      expect(d.explicit.compare).toBe(1);
      expect(d.scaled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ytd compare offers only earlier years that have brews', () => {
    const y = Number(today.slice(0, 4));
    seed([[today, 15], [`${y - 2}-01-01`, 10]]); // nothing in y - 1
    const d = run('?range=ytd');
    expect(d.compareMenus.ytd[0].options.map((o: { value: string }) => o.value)).toEqual(['2']);
    expect(run('?range=ytd&compare=1').explicit.compare).toBeUndefined();
  });

  it('brews per day in 12m counts from the first brew, not the window start', () => {
    seed([[addDays(today, -9), 10], [today, 10]]);
    expect(run().tiles.brewsPerDay).toBe(2 / 10);
  });

  it('an out-of-range compare is ignored', () => {
    const d = run('?range=12m&compare=3');
    expect(d.explicit.compare).toBeUndefined();
    expect(d.deltas).toBeNull();
  });

  const p1w = periodBounds('1w', today);

  it('a longer compare paces totals against the previous 3 months', () => {
    const w3m = comparePeriod('1w', p1w, '3m', '2000-01-01', today)!;
    // dataStart = the day before the 3-month window, so the window is fully tracked.
    seed([[addDays(w3m.start!, -1), 10], [w3m.start!, 10], [w3m.end, 10], [today, 15]]);
    const d = run('?range=1w&compare=3m');
    expect(d.explicit.compare).toBe('3m');
    expect(d.previousPeriod).toEqual(w3m);
    expect(d.scaled).toBe(true);
    const k = 7 / trackedDays(w3m, '2000-01-01', today);
    expect(d.deltas.brews.base).toBeCloseTo(2 * k);
    expect(d.deltas.brews.abs).toBeCloseTo(1 - 2 * k);
    expect(d.deltas.avgDose).toEqual({ abs: 5, pct: 50, base: 10 });
  });

  it('drops a longer window that starts before the first brew', () => {
    seed([[today, 15]]);
    const d = run('?range=1w&compare=3m');
    expect(d.explicit.compare).toBeUndefined();
    expect(d.previousPeriod).toBeNull();
    expect(d.compareMenus['1w'].map((g: { label: string }) => g.label)).toEqual(['Same length']);
  });

  it('All before runs from the first brew to the day before the period', () => {
    const first = addDays(today, -40);
    seed([[first, 10], [today, 15]]);
    const d = run('?range=1w&compare=before');
    expect(d.previousPeriod).toEqual({ start: first, end: addDays(p1w.start!, -1) });
    expect(d.compareMenus['1w'][1]).toMatchObject({ label: 'Longer', options: [{ value: '1m' }, { value: 'before' }] });
  });

  it('a custom range compares against exactly those dates', () => {
    const a = addDays(today, -30);
    const b = addDays(today, -21); // 10 days
    seed([[addDays(today, -40), 10], [a, 10], [b, 10], [today, 15]]);
    const d = run(`?range=1w&compare=${a}..${b}`);
    expect(d.explicit.compare).toBe(`${a}..${b}`);
    expect(d.previousPeriod).toEqual({ start: a, end: b });
    expect(d.deltas.brews.base).toBeCloseTo(1.4); // 2 brews / 10 days × 7
    expect(d.deltas.brews.abs).toBeCloseTo(-0.4);
  });

  it('a custom range works on all time and ignores a future end', () => {
    seed([[addDays(today, -5), 10], [today, 15]]);
    expect(run(`?range=all&compare=${addDays(today, -5)}..${addDays(today, -1)}`).previousPeriod)
      .toEqual({ start: addDays(today, -5), end: addDays(today, -1) });
    expect(run(`?compare=${today}..${addDays(today, 1)}`).explicit.compare).toBeUndefined();
  });

  it('a custom range overlapping the period compares normally', () => {
    seed([[addDays(today, -40), 10], [addDays(today, -2), 10], [today, 15]]);
    const d = run(`?range=1w&compare=${addDays(today, -3)}..${today}`);
    expect(d.previousPeriod).toEqual({ start: addDays(today, -3), end: today });
    expect(d.deltas.brews.base).toBeCloseTo((2 * 7) / 4);
  });

  it('a custom range before the first brew shows no change on totals', () => {
    seed([[today, 15]]);
    const d = run('?range=1w&compare=2020-01-01..2020-01-31');
    expect(d.previousPeriod).toEqual({ start: '2020-01-01', end: '2020-01-31' });
    expect(d.deltas.brews).toBeNull();
    expect(d.deltas.grams).toBeNull();
  });

  it('custom on an empty database', () => {
    getDb().exec('DELETE FROM beanconqueror_brews; DELETE FROM beanconqueror_beans; DELETE FROM coffees;');
    const d = run(`?compare=${today}..${today}`);
    expect(d.previousPeriod).toEqual({ start: today, end: today });
    expect(d.deltas.brews).toBeNull();
    expect(d.customDefault).toEqual({ start: today, end: today });
  });

  it('Custom range… prefills the same-length previous window when it is tracked, else All before', () => {
    seed([[addDays(today, -40), 10], [today, 15]]);
    expect(run('?range=1w').customDefault).toEqual(previousPeriod('1w', p1w));
    seed([[addDays(today, -9), 10], [today, 15]]); // previous week starts before the first brew
    expect(run('?range=1w').customDefault).toEqual({ start: addDays(today, -9), end: addDays(p1w.start!, -1) });
  });

  it('Consumption: measured over the period, per person too', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-10-10T18:00:00Z'));
      setHouseholdSize(getDb(), 2);
      seed([['2026-10-04', 140], ['2026-10-10', 70]]); // 1w = Oct 4–10: 210g / 7 days; 250g bag less the 210 logged = 40g on hand
      expect(run('?range=1w&people=household').consumption).toEqual({
        perDay: 30, perWeek: 210, perMonth: 30 * 30.44, daysToClear: 2, clearBy: '2026-10-12'
      });
      expect(run('?range=1w&people=person').consumption).toMatchObject({ perDay: 15, daysToClear: 3, clearBy: '2026-10-13' });
      expect(run('?range=1w').consumptionDeltas).toBeNull();
    } finally {
      setHouseholdSize(getDb(), 2); // the default
      vi.useRealTimers();
    }
  });

  it('Consumption deltas on the three rates only', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-10-10T18:00:00Z'));
      seed([['2026-09-27', 70], ['2026-10-04', 140]]); // previous week 10 g/day, this week 20
      const d = run('?range=1w&compare=1');
      expect(d.consumptionDeltas.perDay).toEqual({ abs: 10, pct: 100, base: 10 });
      expect(Object.keys(d.consumptionDeltas)).toEqual(['perDay', 'perWeek', 'perMonth']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('Consumption with no brews in the period shows nothing', () => {
    seed([[addDays(today, -40), 10]]);
    expect(run('?range=1w').consumption).toEqual({ perDay: null, perWeek: null, perMonth: null, daysToClear: null, clearBy: null });
  });

  it('empty database: every board empty', () => {
    const db = getDb();
    db.exec('DELETE FROM beanconqueror_brews; DELETE FROM beanconqueror_beans; DELETE FROM coffees;');
    const d = run('?tab=leaderboards&rank=spend&compare=1');
    expect(Object.values(d.boards).every((rows) => (rows as unknown[]).length === 0)).toBe(true);
  });

  it('computes boards only on the leaderboards tab', () => {
    seed([[today, 15]]);
    expect(run().boards).toBeNull();
    const d = run('?tab=leaderboards&rank=grams');
    expect(d.explicit).toMatchObject({ tab: 'leaderboards', rank: 'grams' });
    expect(Object.keys(d.boards)).toHaveLength(16);
    expect(d.boards.roasters).toEqual([expect.objectContaining({ label: 'R', value: 15, bags: 1, brews: 1 })]);
  });

  it('movement against the compare window', () => {
    seed([[today, 15]]);
    expect(run('?tab=leaderboards&rank=brews&range=12m&compare=1').boards.roasters[0].move).toBe('new');
    expect(run('?tab=leaderboards&rank=brews&compare=1').previousPeriod).toBeNull(); // All time: no compare
    expect(run('?tab=leaderboards&rank=brews').boards.roasters[0].move).toBeUndefined();
  });
});

describe('/stats habits and consumption', () => {
  it('computes each tab only when open', () => {
    seed([[today, 15]]);
    expect(run().habits).toBeNull();
    expect(run().consumptionTab).toBeNull();
    expect(run('?tab=habits').habits.tiles.brewDays).toBe(1);
    expect(run('?tab=consumption').consumptionTab.tiles.brewed).toBe(15);
  });
  it('right now on every tab; on hand is remaining grams', () => {
    seed([[today, 15], [addDays(today, -1), 20]]);
    expect(run('?tab=habits').rightNow).toMatchObject({ onHandG: 250 - 35, onHand: 1 });
  });
  it('offers by per range and drops one that does not fit', () => {
    seed([[today, 15]]);
    const d = run('?tab=consumption&range=1w&by=month');
    expect(d.explicit.by).toBeUndefined();
    expect(d.byMenus['1w']).toEqual(['day']);
    expect(d.consumptionTab.by).toBe('day');
  });
});

describe('/stats custom Period', () => {
  const from = addDays(today, -9);
  const to = addDays(today, -3);
  const r = `${from}..${to}`;
  it('returns the span\'s figures and its compare window', () => {
    seed([[addDays(today, -4), 15], [addDays(today, -12), 20], [today, 30]]);
    const d = run(`?range=${r}&compare=1`);
    expect(d.period).toEqual({ start: from, end: to });
    expect(d.tiles.brews).toBe(1);
    expect(d.previousPeriod).toEqual({ start: addDays(from, -7), end: addDays(from, -1) });
    expect(d.deltas).not.toBeNull();
    expect(d.compareMenus[r][0].options).toEqual([{ value: '1', label: 'Previous period' }]);
    expect(d.byMenus[r]).toEqual(['day']);
  });
  it('works on every tab', () => {
    seed([[addDays(today, -4), 15]]);
    for (const tab of ['leaderboards', 'habits', 'consumption'])
      expect(run(`?range=${r}&tab=${tab}`).period.start).toBe(from);
    expect(run(`?range=${r}&tab=consumption`).consumptionTab.by).toBe('day');
  });
  it('a span entirely before the first brew gives empty figures, no crash', () => {
    seed([[today, 15]]);
    const old = '2019-01-01..2019-01-31';
    for (const tab of ['overview', 'leaderboards', 'habits', 'consumption']) {
      const d = run(`?range=${old}&tab=${tab}`);
      expect(d.tiles.brews).toBe(0);
    }
  });
  it('a one-day span', () => {
    seed([[to, 15]]);
    const d = run(`?range=${to}..${to}`);
    expect(d.tiles.brews).toBe(1);
    expect(d.byMenus[`${to}..${to}`]).toEqual(['day']);
  });
  it('ignores a reversed or future-only span', () => {
    seed([[today, 15]]);
    expect(run(`?range=${to}..${from}`).explicit.range).toBeUndefined();
    expect(run(`?range=${addDays(today, 5)}..${addDays(today, 9)}`).explicit.range).toBeUndefined();
  });

  it('loads insights only on its tab, what-if defaults from household size', () => {
    seed(Array.from({ length: 12 }, (_, i) => [addDays(today, -i), 15] as [string, number]));
    const d = run('?tab=insights&range=all&drinkers=3&theme=money');
    expect(d.insights.whatIf.defaults.drinkers).toBe(d.householdSize);
    expect(run().insights).toBeNull();
    expect(run('?tab=records').insights).toBeNull();
  });

  it('loads records or milestones only on their tab', () => {
    seed(Array.from({ length: 12 }, (_, i) => [addDays(today, -i), 15] as [string, number]));
    const r = run('?tab=records&range=all');
    expect(r.records.sections.map((x: { key: string }) => x.key)).toContain('taste');
    expect(r.milestones).toBeNull();
    const m = run('?tab=milestones');
    expect(m.milestones.months).toBeDefined();
    expect(m.records).toBeNull();
    expect(run().records).toBeNull();
  });

});

describe('brewing lab tabs', () => {
  it('computes only the open lab tab', () => {
    seed([[today, 15]]);
    for (const t of ['sweetspots', 'brewing', 'water', 'gear'] as const) {
      const d = run(`?tab=${t}`);
      const keys = { sweetspots: 'sweetSpots', brewing: 'brewing', water: 'water', gear: 'gear' } as const;
      for (const [tab, key] of Object.entries(keys)) expect(d[key] === null).toBe(tab !== t);
      expect(d.lab).not.toBeNull();
    }
    expect(run('?tab=overview').lab).toBeNull();
  });
  it('each Band/Exact toggle reaches its own Brewing chart (dosing=exact → dose exact)', () => {
    seed([[today, 15], [today, 15], [today, 17], [today, 17]]);
    const dose = (q: string) => run(`?tab=brewing&dial=all${q}`).brewing.vars.find((v: { key: string }) => v.key === 'dose').bands.map((b: { label: string }) => b.label);
    expect(dose('')).toEqual(['< 16g', '16–18g']);
    expect(dose('&dosing=exact')).toEqual(['15g', '17g']);
    expect(dose('&temp=exact&ratio=exact')).toEqual(['< 16g', '16–18g']);
  });
  it('lab values come from the data: a real bag slug stays, junk drops', () => {
    seed([[today, 15]]);
    const { slug } = getDb().prepare('SELECT slug FROM coffees').get() as { slug: string };
    expect(run(`?tab=sweetspots&bag=${slug}&grinder=nope&roast=Light`).explicit).toMatchObject({ bag: slug, grinder: undefined, roast: undefined });
  });
  it('lab picks survive a non-lab tab (Sweet spots → Insights → back keeps them)', () => {
    seed([]);
    const db = getDb();
    db.exec('DELETE FROM beanconqueror_grinders;');
    db.prepare(`INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('g1', 'A4Z', ?)`).run(today);
    for (const i of [1, 2, 3]) {
      const { id } = createCoffee(db, {
        roaster: 'R', coffee_name: `L${i}`, origin: null, roast_level: 'Light', processing: 'Washed', amount_g: 250, cost: 25,
        roast_date: today, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null
      });
      db.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES (?, 'C', ?, ?)`).run(`l${i}`, today, id);
      db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, mill_id, ground_coffee_g, rating, imported_at) VALUES (?, ?, 'g1', 15, 8, ?)`)
        .run(`${today}T15:00:0${i}.000Z`, `l${i}`, today);
    }
    const { slug } = db.prepare(`SELECT slug FROM coffees WHERE coffee_name = 'L1'`).get() as { slug: string };
    const d = run(`?tab=insights&bag=${slug}&roast=Light&grinder=a4z`);
    expect(d.explicit).toMatchObject({ tab: 'insights', bag: slug, roast: 'Light', grinder: 'a4z' });
    expect(d.lab).toBeNull();
  });
});

describe('once dialed', () => {
  const rate = (rs: number[]) => {
    const db = getDb();
    const ids = db.prepare('SELECT id FROM beanconqueror_brews ORDER BY bc_created_at').all() as { id: number }[];
    ids.forEach(({ id }, i) => db.prepare('UPDATE beanconqueror_brews SET rating = ? WHERE id = ?').run(rs[i], id));
  };
  const days = (k: number) => Array.from({ length: k }, (_, i) => [addDays(today, i - k + 1), 15] as [string, number]);
  // 12 rated brews → skip the first 2, leaving the 10 the average needs.
  const R = [5, 6, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8];
  it('default skips the dial-in brews; dial=all keeps them', () => {
    seed(days(12));
    rate(R);
    expect(run('?range=all').tiles.avgRating).toBe(8);
    expect(run('?range=all&dial=all').tiles.avgRating).toBeCloseTo(91 / 12, 1);
    expect(run('?range=all').tiles.brews).toBe(12); // counts stay whole
  });
  it('position is bag-intrinsic: a period starting mid-bag still skips by whole-history position', () => {
    seed(days(12));
    rate(R);
    const mid = `?range=${addDays(today, -10)}..${today}`; // brews 2–12
    expect(run(mid).tiles.avgRating).toBe(8);
    expect(run(`${mid}&dial=all`).tiles.avgRating).toBeCloseTo(86 / 11, 1);
  });
  it('only dial-in brews in the period: no rating, no NaN', () => {
    seed(days(8));
    rate(R);
    const d = run(`?range=${addDays(today, -7)}..${addDays(today, -6)}`);
    expect(d.tiles).toMatchObject({ avgRating: null, rated: 0, brews: 2 });
    expect(JSON.stringify(d)).not.toMatch(/NaN/);
  });
  it('dial-in views keep every brew', () => {
    seed(days(8));
    rate(R);
    const b = run('?tab=brewing&range=all').brewing;
    // Whole-history brews #1 and #2 are dial-in (unrated when scored): the chart still has them.
    expect(b.dialIn.map((x: { label: string }) => x.label)).toEqual(expect.arrayContaining(['#1', '#2']));
  });
});

describe('rating views need 10 counted rated brews', () => {
  const days = (k: number) => Array.from({ length: k }, (_, i) => [addDays(today, i - k + 1), 15] as [string, number]);
  it('Habits rating measure and Consumption rating trend fall back below 10; both stay at 10', () => {
    seed(days(9));
    expect(run('?tab=habits&measure=rating&range=all&ratings=all&dial=all').ratingOn).toBe(false);
    expect(run('?tab=habits&measure=rating&range=all&ratings=all&dial=all').habits.bySampleHour).toBeNull(); // computed as Brews
    expect(run('?tab=consumption&trend=rating&range=all&ratings=all&dial=all').consumptionTab.trendLabel).not.toBeNull(); // the Unit line, not a rating one
    seed(days(10));
    expect(run('?tab=habits&measure=rating&range=all&ratings=all&dial=all').ratingOn).toBe(true);
    expect(run('?tab=habits&measure=rating&range=all&ratings=all&dial=all').habits.bySampleHour).not.toBeNull();
    expect(run('?tab=consumption&trend=rating&range=all&ratings=all&dial=all').consumptionTab.trendLabel).toBeNull();
  });
});

describe('page-wide coffees filter', () => {
  // Two bags: Washed (2 brews) and Natural (3 brews), both rated 8; `decaf` makes the second a decaf bag.
  // `base`: the Washed bag's brews (Natural gets one more); 4 makes both full bags for the group boards.
  function seedTwo(decaf = false, base = 2) {
    const db = getDb();
    db.exec('DELETE FROM beanconqueror_brews; DELETE FROM beanconqueror_beans; DELETE FROM coffees;');
    const ins = db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, ground_coffee_g, rating, imported_at) VALUES (?, ?, 15, 8, ?)`);
    (['Washed', 'Natural'] as const).forEach((processing, k) => {
      const { id } = createCoffee(db, {
        roaster: `R${k}`, coffee_name: processing, origin: k ? 'Kenya' : 'Ethiopia', roast_level: 'Light', processing, amount_g: 250, cost: 25,
        roast_date: today, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null
      });
      if (decaf && k) db.prepare('UPDATE coffees SET decaf = 1 WHERE id = ?').run(id);
      db.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES (?, ?, ?, ?)`).run(`b${k}`, processing, today, id);
      for (let i = 0; i < base + k; i++) ins.run(`${today}T1${k}:00:0${i}.000Z`, `b${k}`, today);
    });
  }
  it('every tab loader sees only the matching coffees', () => {
    seedTwo();
    const q = '?range=all&process=washed';
    expect(run(q).explicit.process).toBe('Washed');
    expect(run(q).tiles.brews).toBe(2);
    expect(run(`${q}&tab=leaderboards&rank=brews`).boards.coffees).toHaveLength(1);
    expect(run(`${q}&tab=habits`).habits.tiles.brewDays).toBe(1);
    expect(run(`${q}&tab=records`).records).not.toBeNull();
    expect(run(`${q}&tab=sweetspots`).sweetSpots.matching).toEqual({ bags: 1, brews: 2 });
    // One filtered figure per remaining tab: each loader got the payload, built from the Washed bag's 2 brews only.
    for (const t of ['brewing', 'water', 'gear', 'insights'] as const) expect(run(`${q}&tab=${t}`)[t]).not.toBeNull();
    expect(run(`${q}&tab=milestones`).milestones.totals.find((x: { key: string }) => x.key === 'brews').value).toBe(2);
    expect(run(`${q}&tab=consumption`).consumptionTab).not.toBeNull();
  });
  it('picker options come from the unfiltered data', () => {
    seedTwo();
    expect(run('?process=Washed').coffeeOptions.processes).toEqual(['Natural', 'Washed']);
  });
  it('unknown coffee values drop', () => {
    seedTwo();
    expect(run('?origin=Mars&roaster=Nobody').explicit).toMatchObject({ origin: undefined, roaster: undefined });
  });
  it('filter that empties the period: zeros and nulls, no NaN', () => {
    seedTwo();
    const d = run('?roaster=R0&range=1w&tab=leaderboards');
    const e = run(`?roaster=R0&range=${addDays(today, -30)}..${addDays(today, -20)}`);
    expect(e.tiles).toMatchObject({ brews: 0, avgRating: null });
    expect(JSON.stringify([d, e])).not.toMatch(/NaN/);
  });
  it('caffeine: default counts decaf but skips its ratings; decaf keeps only it; all rates both', () => {
    seedTwo(true);
    const t = (q: string) => run(`?range=all&ratings=all${q}`).tiles;
    expect(t('')).toMatchObject({ brews: 5, rated: 2, avgRating: null });
    expect(t('&caffeine=decaf')).toMatchObject({ brews: 3, rated: 3, avgRating: null });
    expect(t('&caffeine=all')).toMatchObject({ brews: 5, rated: 5 });
    const boards = (q: string) => run(`?range=all&tab=leaderboards&rank=brews${q}`).boards.coffees;
    expect(boards('')).toHaveLength(2); // counts keep the decaf bag
    expect(boards('&caffeine=decaf')).toHaveLength(1);
    expect(run('?caffeine=CAF').explicit.caffeine).toBeUndefined();
  });
  it('the account default drives the absent case; an explicit param overrides; the Caffeinated vs. decaf board ignores it', () => {
    seedTwo(true);
    const t = (q: string) => run(`?range=all&ratings=all${q}`).tiles;
    const setDefault = (c: string) => setDefaultCaffeine(getDb(), c);
    try {
      setDefault('decaf');
      expect(run('').defaultCaffeine).toBe('decaf');
      expect(t('')).toMatchObject({ brews: 3, rated: 3 }); // as ?caffeine=decaf
      expect(t('&caffeine=caffeinated')).toMatchObject({ brews: 5, rated: 2 });
      setDefault('all');
      expect(t('')).toMatchObject({ brews: 5, rated: 5 });
      expect(t('&caffeine=decaf')).toMatchObject({ brews: 3 });
      expect(run('?range=all&tab=leaderboards&rank=brews').boards.coffees).toHaveLength(2);
      setDefault('decaf');
      expect(run('?range=all&tab=leaderboards&rank=brews').boards.coffees).toHaveLength(1);
      const kinds = (q: string) => run(`?range=all&tab=leaderboards&rank=rating&ratings=all&dial=all${q}`).boards.caffeine.map((r: { label: string }) => r.label).sort();
      expect(kinds('')).toEqual(['Caffeinated', 'Decaf']);
    } finally {
      setDefault('caffeinated');
    }
  });
  it('Overview last brews and finished bags show every coffee and its rating, whatever Caffeine says', () => {
    seedTwo(true);
    const r = (q: string) => run(`?tab=overview${q}`).recent;
    const base = r('');
    expect(base.brews).toHaveLength(5);
    expect(base.brews.every((b: { rating: number | null }) => b.rating !== null)).toBe(true);
    for (const q of ['&caffeine=decaf', '&caffeine=caffeinated', '&caffeine=all']) expect(r(q), q).toEqual(base);
    try {
      setDefaultCaffeine(getDb(), 'decaf');
      expect(r('')).toEqual(base);
    } finally {
      setDefaultCaffeine(getDb(), 'caffeinated');
    }
  });
  it('Caffeine board ignores the Caffeine filter: both kinds under the default, Decaf and All', () => {
    seedTwo(true);
    const kinds = (q: string) => run(`?range=all&tab=leaderboards&rank=rating&ratings=all&dial=all${q}`).boards.caffeine.map((r: { label: string }) => r.label).sort();
    for (const q of ['', '&caffeine=decaf', '&caffeine=all', '&caffeine=caffeinated']) expect(kinds(q), q).toEqual(['Caffeinated', 'Decaf']);
    // The other boards still follow it.
    expect(run('?range=all&tab=leaderboards&rank=brews&caffeine=decaf').boards.coffees).toHaveLength(1);
  });
  it('Caffeine board is absent while only one kind has rated brews, present with both', () => {
    const rows = (q = '') => run(`?range=all&tab=leaderboards&rank=rating&ratings=all&dial=all${q}`).boards.caffeine;
    seedTwo();
    expect(rows()).toEqual([]);
    seedTwo(true);
    expect(rows()).toHaveLength(2);
    expect(rows('&roaster=R1')).toEqual([]); // the other filters narrow it to the decaf bag alone
  });
  it('See all shows every bag: a roaster of one 1-brew decaf bag (the seed\'s Onyx) is on the rating board (user, 2026-10-17)', () => {
    seedTwo(true, 0); // R1: one decaf bag, one rated brew
    const roasters = (q: string) => run(`?range=all&tab=leaderboards&caffeine=all${q}`).boards.roasters.map((r: { label: string }) => r.label);
    expect(roasters('&avg=raw&ratings=all&dial=all')).toContain('R1');
    // k2 has no cutoff and every bag counts (weighted by its brews): R1 shows; min3 drops the 1-bag group.
    expect(roasters('&avg=k2&ratings=all&dial=all')).toContain('R1');
    // The note offers it: Score hid the row.
    expect(run('?range=all&tab=leaderboards&caffeine=all&ratings=all&dial=all').hidden.rowsBy.roasters).toEqual(['avg']);
  });
  it('Leaderboards: boards the confident cutoff emptied are named; truly empty ones are not', () => {
    seedTwo(false, 4);
    const d = run('?range=all&ratings=all&dial=all&tab=leaderboards&process=Washed');
    expect(d.boards.roasters).toEqual([]);
    expect(d.boardsCut).toEqual(expect.arrayContaining(['roasters', 'origins']));
    expect(d.boardsCut).not.toContain('coffees'); // one bag of 4 rated brews passes the one-bag rule
    expect(d.boardsCut).not.toContain('dripper'); // no dripper recorded: no rated group at all
    expect(run('?range=all&ratings=all&dial=all&tab=leaderboards&process=Washed&avg=raw').boardsCut).toEqual([]);
    expect(run('?tab=leaderboards&roaster=R0&range=' + addDays(today, -30) + '..' + addDays(today, -20)).boardsCut).toEqual([]);
  });
  it('See all: rows the boards gain and rated brews left out, vs avg=raw, ratings=all, dial=all', () => {
    seedTwo(false, 4);
    // One calibration-period brew on the Washed bag: left out by Calibrated ratings.
    getDb().prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, ground_coffee_g, rating, imported_at) VALUES (?, 'b0', 15, 6, ?)`)
      .run('2026-05-01T10:00:00.000Z', today);
    const h = (q: string) => run(`?range=all${q}`).hidden;
    // dial=all: a 4–5-brew bag once dialed is under the 4-brew full-bag rule, which See all's Raw step relaxes (Score).
    expect(h('&tab=leaderboards&process=Washed&dial=all')).toEqual({ rows: expect.objectContaining({ roasters: 1, origins: 1 }), brews: 1, rowsBy: expect.objectContaining({ roasters: ['avg'] }), why: ['ratings'] });
    expect(h('&tab=leaderboards&process=Washed&avg=raw&dial=all')).toEqual({ rows: {}, rowsBy: {}, brews: 1, why: ['ratings'] });
    expect(h('&tab=records&ratings=all&dial=all')).toEqual({ rows: {}, rowsBy: {}, brews: 0, why: [] });
    expect(h('&tab=leaderboards&avg=raw&ratings=all&dial=all')).toEqual({ rows: {}, rowsBy: {}, brews: 0, why: [] });
    expect(h('&tab=consumption')).toBeNull();
    // An unlinked brew (no bag) never shows in rating views, so it isn't "left out".
    getDb().prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, ground_coffee_g, rating, imported_at) VALUES (?, NULL, 15, 6, ?)`)
      .run('2026-05-02T10:00:00.000Z', today);
    expect(h('&tab=records&dial=all')).toMatchObject({ brews: 1, why: ['ratings'] });
  });
  it('Records with caffeine=decaf sees only the decaf bag', () => {
    seedTwo(true);
    const top = (q: string) => run(`?range=all&ratings=all&dial=all&tab=records${q}`).records.topBrews;
    // Top brews waits for 10 counted rated brews: with 3 (decaf) or 2 (default) the list is left out.
    expect(top('&caffeine=decaf')).toEqual([]);
    expect(top('')).toEqual([]);
  });
});

describe('the mixed-roast nudge', () => {
  // Two roast levels, 5 bags × 4 rated brews each, bag means 1 point apart: past the pooled rule both sides and the t test.
  function seedRoasts() {
    const db = getDb();
    db.exec('DELETE FROM beanconqueror_brews; DELETE FROM beanconqueror_beans; DELETE FROM coffees;');
    const ins = db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, ground_coffee_g, rating, imported_at) VALUES (?, ?, 15, ?, ?)`);
    [['Light', 8.5], ['Dark', 7.5]].forEach(([roast, r], k) => [0, 1, 2, 3, 4].forEach((j) => {
      const bean = `b${k}${j}`;
      const { id } = createCoffee(db, {
        roaster: 'R', coffee_name: bean, origin: null, roast_level: roast as string, processing: 'Washed', amount_g: 250, cost: 25,
        roast_date: today, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null
      });
      db.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES (?, ?, ?, ?)`).run(bean, bean, today, id);
      for (let i = 0; i < 4; i++) ins.run(`${today}T1${k}:${j}0:0${i}.000Z`, bean, (r as number) + (j - 2) * 0.1, today);
    }));
  }
  it('shows on mixed roasts; a Roast filter or rank=like turns it off', () => {
    seedRoasts();
    const q = '?range=all&ratings=all&dial=all&tab=leaderboards';
    expect(run(q).roastMix?.map((x: { roast: string }) => x.roast)).toEqual(['Light', 'Dark']);
    expect(run(`${q}&roast=Light`).roastMix).toBeNull();
    expect(run(`${q}&rank=like`).roastMix).toBeNull();
  });
});

describe('brew filters', () => {
  // Bag A: 8 rated brews, the first 2 Origami then V60 (water W1). Bag B: 6 rated Origami brews (W2). All 15 g.
  // Once dialed (dialed.ts) skips A's first 2 and B's first 1, by position over each bag's whole history.
  const A = (i: number) => addDays(today, -20 + i);
  const B = (i: number) => addDays(today, -10 + i);
  function seedBrews() {
    const db = getDb();
    db.exec('DELETE FROM beanconqueror_brews; DELETE FROM beanconqueror_beans; DELETE FROM coffees; DELETE FROM beanconqueror_methods;');
    for (const m of ['V60', 'Origami']) db.prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES (?, ?, 'POUR OVER', ?)`).run(m, m, today);
    const ins = db.prepare(
      `INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, water, ground_coffee_g, rating, imported_at)
       VALUES (?, ?, ?, ?, 15, 8, ?)`
    );
    ['A', 'B'].forEach((n) => {
      const { id } = createCoffee(db, {
        roaster: 'R', coffee_name: n, origin: null, roast_level: null, processing: 'Washed', amount_g: 250, cost: 25,
        roast_date: today, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null
      });
      db.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES (?, ?, ?, ?)`).run(`bean${n}`, n, today, id);
    });
    for (let i = 0; i < 8; i++) ins.run(`${A(i)}T15:00:00.000Z`, 'beanA', i < 2 ? 'Origami' : 'V60', 'W1', today);
    for (let i = 0; i < 6; i++) ins.run(`${B(i)}T15:00:00.000Z`, 'beanB', 'Origami', 'W2', today);
  }

  it('brews narrow on Overview', () => {
    seedBrews();
    const d = run('?range=all&brewer=V60');
    expect(d.tiles.brews).toBe(6);
    expect(d.brewFilters).toEqual({ brewer: 'V60' });
  });
  it('an old dripper= link redirects (307) to brewer=', () => {
    seedBrews();
    const to = (q: string) => { try { run(q); } catch (e) { return e as { status: number; location: string }; } };
    expect(to('?range=all&dripper=V60')).toMatchObject({ status: 307, location: '/users/tester/stats?range=all&brewer=V60' });
    expect(to('?dripper=Nope')).toMatchObject({ status: 307, location: '/users/tester/stats?' }); // an unknown brewer is dropped, as a filter it was
    expect(to('?brewer=V60')).toBeUndefined();
  });
  it('whole-bag figures ignore brew filters', () => {
    seedBrews();
    const [u, f] = [run('?range=all'), run('?range=all&brewer=V60')];
    expect(f.rightNow).toEqual(u.rightNow);
    expect(f.consumption.daysToClear).toBe(u.consumption.daysToClear);
    expect(f.consumption.daysToClear).not.toBeNull();
    expect(f.tiles.spend).toBe(u.tiles.spend);
    expect(f.tiles.bagsFinished).toBe(u.tiles.bagsFinished);
    expect(f.consumption.perDay).toBeLessThan(u.consumption.perDay);
    const [cu, cf] = [run('?range=all&tab=consumption'), run('?range=all&tab=consumption&brewer=V60')];
    for (const k of ['onHand', 'net', 'daysToClear'] as const) expect(cf.consumptionTab.tiles[k]).toBe(cu.consumptionTab.tiles[k]);
    expect(cf.consumptionTab.backlog).toEqual(cu.consumptionTab.backlog);
    expect(cf.consumptionTab.tiles.brewed).toBeLessThan(cu.consumptionTab.tiles.brewed);
  });
  it('dial-in status is positional under a brew filter', () => {
    seedBrews();
    const hidden = (q: string) => run(`?range=all&ratings=all&tab=leaderboards${q}`);
    // Unfiltered: A's first 2 and B's first 1 are dial-in.
    expect(hidden('').hidden.brews).toBe(3);
    // V60 is A's brews 3-8: none is a dial-in brew, so none is hidden (not re-numbered from 1 on the subset).
    expect(hidden('&brewer=V60').hidden.brews).toBe(0);
    expect(hidden('&brewer=V60').tiles.rated).toBe(6);
    // Origami keeps A's first 2 and B's first as dial-in.
    expect(hidden('&brewer=Origami').hidden.brews).toBe(3);
    expect(hidden('&brewer=Origami').tiles.rated).toBe(5);
  });
  it('every leaderboard applies every brew filter, its own dimension included', () => {
    seedBrews();
    const d = run('?range=all&tab=leaderboards&rank=brews&brewer=V60&water=W1');
    const counts = (rows: { label: string; value: number }[]) => Object.fromEntries(rows.map((r) => [r.label, r.value]));
    expect(counts(d.boards.dripper)).toEqual({ V60: 6 });
    expect(counts(d.boards.water)).toEqual({ W1: 6 });
    expect(counts(run('?range=all&tab=leaderboards&rank=brews').boards.dripper)).toEqual({ V60: 6, Origami: 8 });
  });
  it('filters not offered on this tab do nothing', () => {
    seedBrews();
    const g = run('?tab=spend&brewer=V60');
    expect(g.brewFilters).toEqual({});
    expect(g.explicit.brewer).toBe('V60');
  });
  it('gear filters narrow the tabs that gained them', () => {
    seedBrews();
    const matching = (q: string) => run(`?range=all&ratings=all&dial=all&tab=sweetspots${q}`).sweetSpots.matching.brews;
    expect(matching('&brewer=V60')).toBeLessThan(matching(''));
    const brews = (tab: string, q: string) => run(`?range=all&tab=${tab}${q}`).milestones.totals.find((x: { key: string }) => x.key === 'brews').value;
    expect(brews('milestones', '&brewer=V60')).toBe(6);
    expect(run('?range=all&tab=milestones').milestones.totals.find((x: { key: string }) => x.key === 'brews').value).toBe(14);
    expect(run('?range=all&tab=gear&brewer=V60').brewFilters).toEqual({ brewer: 'V60' });
  });
  it('grinder is a brew filter by slug, applied by name', () => {
    seedBrews();
    const db = getDb();
    db.exec(`DELETE FROM beanconqueror_grinders; INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('g1', 'A4Z', '${today}'), ('g2', 'ZP6', '${today}')`);
    db.prepare(`UPDATE beanconqueror_brews SET mill_id = CASE WHEN rowid % 2 = 0 THEN 'g1' ELSE 'g2' END`).run();
    const d = run('?range=all&grinder=a4z');
    expect(d.brewFilters).toEqual({ grinder: 'A4Z' });
    expect(d.tiles.brews).toBe(7);
    expect(run('?range=all&tab=sweetspots&grinder=a4z').brewFilters).toEqual({ grinder: 'A4Z' });
    expect(run('?range=all').brewOptions.grinders.map((g: { slug: string }) => g.slug).sort()).toEqual(['a4z', 'zp6']);
  });
  it('the grind charts show the grinder\'s most used burr set over all time (#189)', () => {
    seed([['2020-01-01', 15], ['2020-01-02', 15], [today, 15]]);
    const db = getDb();
    db.exec(`DELETE FROM beanconqueror_grinders; INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('gb', 'Mill', '${today}');
      UPDATE beanconqueror_brews SET mill_id = 'gb', grind_setting = '2.0'`);
    saveGrinderBurrs(db, 'Mill', { sets: ['Alpha', 'Beta'], history: [{ burrs: 'Alpha', from: null }, { burrs: 'Beta', from: today }] });
    for (const tab of ['brewing', 'sweetspots']) expect(run(`?tab=${tab}&range=30d`).grindOn).toBe('Mill, Alpha');
    saveGrinderBurrs(db, 'Mill', { sets: ['Alpha'], history: [{ burrs: null, from: null }, { burrs: 'Alpha', from: today }] });
    expect(run('?tab=brewing&burrs=mill-stock').grindOn).toBe('Mill stock burrs');
    db.exec('DELETE FROM grinder_burr_sets; DELETE FROM grinder_burr_defaults');
  });
  it('the Burrs filter, and the grind charts that follow it (#189)', () => {
    // Mill: 3 brews on Alpha (the default), 1 ticking Beta. Second: 2 ticking Beta. Third: 1 ticking Gamma.
    seed([1, 2, 3, 4, 5, 6, 7].map((i) => [addDays(today, -i), 15] as [string, number]));
    const db = getDb();
    db.exec(`DELETE FROM beanconqueror_grinders; DELETE FROM beanconqueror_methods; DELETE FROM beanconqueror_method_tools; DELETE FROM beanconqueror_brew_tools;
      INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('gm', 'Mill', 'x'), ('gs', 'Second', 'x'), ('gt', 'Third', 'x');
      INSERT INTO beanconqueror_methods (id, name, imported_at) VALUES ('m', 'V60', 'x');
      INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('Beta', 'm', 'Beta'), ('Gamma', 'm', 'Gamma');
      INSERT INTO tool_kinds (name, kind, updated_at) VALUES ('Beta', 'burrs', 'x'), ('Gamma', 'burrs', 'x');
      UPDATE beanconqueror_brews SET bc_uuid = 'u' || rowid, preparation_id = 'm', grind_setting = '2.0', mill_id = 'gm'`);
    const ids = (db.prepare(`SELECT bc_uuid FROM beanconqueror_brews ORDER BY bc_created_at`).all() as { bc_uuid: string }[]).map((r) => r.bc_uuid);
    const mill = db.prepare(`UPDATE beanconqueror_brews SET mill_id = ? WHERE bc_uuid = ?`), tick = db.prepare(`INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES (?, ?)`);
    tick.run(ids[3], 'Beta');
    for (const i of [4, 5]) { mill.run('gs', ids[i]); tick.run(ids[i], 'Beta'); }
    mill.run('gt', ids[6]); tick.run(ids[6], 'Gamma');
    saveGrinderBurrs(db, 'Mill', { sets: ['Alpha', 'Beta'], history: [{ burrs: 'Alpha', from: null }] });
    const on = (q: string) => run(`?tab=brewing&range=all${q}`).grindOn;
    expect(on('')).toBe('Mill, Alpha');
    expect(on('&burrs=alpha')).toBe('Mill, Alpha');
    expect(on('&burrs=beta')).toBe('Second'); // the grinder Beta is used on most: it has only ever had Beta
    expect(on('&burrs=beta&grinder=mill')).toBe('Mill, Beta');
    for (const tab of ['brewing', 'sweetspots']) {
      const d = run(`?tab=${tab}&range=all&grinder=mill&burrs=gamma`);
      expect([d.grindOn, d.brewFilters]).toEqual([null, { grinder: 'Mill', burrs: 'Gamma' }]);
    }
    const d = run('?range=all&burrs=beta');
    expect([d.tiles.brews, d.brewFilters, d.grindOn]).toEqual([3, { burrs: 'Beta' }, null]);
    expect(d.brewOptions.burrs.map((g: { slug: string }) => g.slug)).toEqual(['alpha', 'beta', 'gamma']);
    expect(run('?range=all&burrs=nope').explicit.burrs).toBeUndefined();
    // The Burrs board (the two-ticked case is in leaderboards.test), shown only to an account with burr sets.
    const board = () => run('?tab=leaderboards&range=all&rank=brews');
    const b = board();
    expect(b.gearBoards).toContain('burrs');
    expect(b.boards.burrs.map((r: { label: string }) => r.label).sort()).toEqual(['Alpha', 'Beta', 'Gamma']);
    db.exec('DELETE FROM grinder_burr_sets; DELETE FROM grinder_burr_defaults; DELETE FROM tool_kinds; DELETE FROM beanconqueror_brew_tools; DELETE FROM beanconqueror_method_tools');
    const none = board();
    expect([none.gearBoards.includes('burrs'), none.boards.burrs]).toEqual([false, []]);
  });
  it('a brew filter that empties the period', () => {
    seedBrews();
    expect(run('?brewer=Nope').explicit.brewer).toBeUndefined();
    const w = `?range=${A(0)}..${A(1)}&brewer=V60`; // only A's two Origami brews
    const d = run(w);
    expect(d.tiles).toMatchObject({ brews: 0, avgRating: null });
    for (const tab of ['overview', 'consumption', 'records', 'insights']) expect(JSON.stringify(run(`${w}&tab=${tab}`))).not.toMatch(/NaN/);
  });
  it('brew options come from unfiltered data', () => {
    seedBrews();
    expect(run('?brewer=V60').brewOptions.drippers).toEqual(['Origami', 'V60']);
  });

  it('old gear showcase addresses redirect (308) to /gear with only its params; other tabs and a bare gear tab stay', () => {
    const to = (q: string) => { try { run(q); } catch (e) { return e as { status: number; location: string }; } };
    expect(to('?tab=gear&card=x')).toMatchObject({ status: 308, location: '/users/tester/gear' }); // a junk card key is dropped, the address still moved
    expect(to('?tab=gear&gear=grinder')).toMatchObject({ status: 308, location: '/users/tester/gear' }); // the old kind filter is dropped
    expect(to('?tab=gear&card=dripper-v60&range=1w')).toMatchObject({ status: 308, location: '/users/tester/gear?card=dripper-v60' });
    expect(to('?tab=gear&gear=grinder&retired=open&range=all')).toMatchObject({ status: 308, location: '/users/tester/gear?retired=grinders%2Cburr-sets%2Cmachines%2Cdrippers%2Cbrewers%2Cbaskets%2Cportafilters%2Ctampers%2Cpuck-screens%2Cfilters%2Caccessories' });
    expect(to('?tab=gear')).toBeUndefined();
    expect(to('?tab=overview&gear=dripper')).toBeUndefined();
  });
  // Every brew of the given bags on one method (id `method`); readings and recipe matches as the pours tests need.
  let pourBrewId = 0;
  function addPourBags(bags: number[], method: string) {
    const db = getDb();
    const reading = JSON.stringify({ v: 1, pours: [0, 1, 2].map((i) => ({ startS: i * 30, durationS: 10, grams: 50, avgGps: 5, peakGps: 8, speed: 'slow', bloom: i === 0, contactS: 30 })), swirls: [], tares: [], bloomCount: 1, bloomHoldS: 30, immersion: false, totalS: 140, drawdownS: 40 });
    for (const bag of bags) {
      const { id } = createCoffee(db, { roaster: 'R', coffee_name: `C${bag}`, origin: null, roast_level: null, processing: 'Washed', amount_g: 250, cost: 25, roast_date: today, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null });
      db.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES (?, ?, ?, ?)`).run(`b${bag}`, `C${bag}`, today, id);
      // Four recipe brews before the Calibrated date, two unmatched ones after it.
      for (const [date, rating, match] of [['2026-03-01', 8, 1], ['2026-03-02', 8, 1], ['2026-03-03', 8, 1], ['2026-03-04', 8, 1], [today, 7, 0], [today, 6, 0]] as const) {
        const brewId = ++pourBrewId, uuid = `00000000-0000-4000-8000-${String(brewId).padStart(12, '0')}`;
        db.prepare(`INSERT INTO beanconqueror_brews (id, bc_created_at, bc_uuid, bean_id, ground_coffee_g, rating, preparation_id, imported_at) VALUES (?, ?, ?, ?, 15, ?, ?, ?)`).run(brewId, `${date}T15:00:${String(brewId).padStart(2, '0')}.000Z`, uuid, `b${bag}`, rating, method, today);
        db.prepare(`INSERT INTO brew_pour_readings (bc_uuid, detector_version, flow_uploaded_at, pattern, pour_count, bloom_count, swirl_count, low_confidence, immersion, reading, read_at) VALUES (?, 3, 'x', 'p', 3, 1, 0, 0, 0, ?, 'x')`).run(uuid, reading);
        if (match) db.prepare(`INSERT INTO brew_recipe_matches (brew_id, recipe_id, how) VALUES (?, 1, 'match')`).run(brewId);
      }
    }
  }
  function seedPours(style: string, override?: BrewerType) {
    seed([[today, 15]]);
    const db = getDb();
    db.exec('DELETE FROM beanconqueror_brews; DELETE FROM beanconqueror_beans; DELETE FROM coffees; DELETE FROM recipes; DELETE FROM brew_pour_readings; DELETE FROM brew_recipe_matches;');
    pourBrewId = 0;
    db.prepare(`INSERT INTO recipes (id, name, definition, created_at, updated_at) VALUES (1, 'Rcp', '{"v":1,"pours":[],"pourCount":{"min":1,"max":9},"drippers":[]}', 'x', 'x')`).run();
    db.prepare(`INSERT OR REPLACE INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('pm', 'Pours Brewer', ?, ?)`).run(style, today);
    if (override) setBrewerType(db, 'Pours Brewer', override);
    addPourBags([1, 2, 3], 'pm');
  }
  // Three more bags on an espresso method overridden to soup, with the same readings.
  function addSoupBrewsWithReadings() {
    getDb().prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('sm', 'Soup Brewer', 'ESPRESSO', ?)`).run(today);
    setBrewerType(getDb(), 'Soup Brewer', 'soup');
    addPourBags([4, 5, 6], 'sm');
  }
  it('pours: only on tab=pours; Calibrated names the recipe it hides, ratings=all does not', () => {
    seedPours('POUR OVER');
    const db = getDb();
    expect(run('?tab=brewing&range=all').pours).toBeNull();
    const d = run('?tab=pours&range=all&dial=all');
    expect(d.pours).not.toBeNull();
    expect(d.pours.hiddenByRatings).toEqual(['Rcp']);
    expect(run('?tab=pours&range=all&dial=all&ratings=all').pours.hiddenByRatings).toEqual([]);
    // Calibrated hides every recipe: the tab keeps the note's data (the page shows the empty line plus the note).
    db.exec(`UPDATE beanconqueror_brews SET rating = NULL WHERE bc_created_at >= '2026-06-01'`);
    const none = run('?tab=pours&range=all&dial=all').pours;
    expect(none).toMatchObject({ recipes: [], technique: [], hiddenByRatings: ['Rcp'] });
  });

  it('Pours is hidden without pour-over or immersion brews; tab=pours falls back', () => {
    seedPours('ESPRESSO', 'soup');
    const d = run('?tab=pours&range=all&dial=all');
    expect(d.explicit.tab).toBeUndefined();
    expect(d.pours).toBeNull();
    expect(d.statsPours).toBe(false);
    expect(d.tiles).not.toBeNull(); // Overview rendered
  });
  it('Pours counts only pour-over and immersion brews', () => {
    seedPours('POUR OVER');
    const only = run('?tab=pours&range=all&dial=all').pours;
    addSoupBrewsWithReadings();
    expect(run('?tab=pours&range=all&dial=all').pours).toEqual(only);
  });

  it('gear tab: the Your gear panel is every active piece of gear, with its figures and specs, whatever the period', () => {
    const db = getDb();
    db.exec('DELETE FROM beanconqueror_brews; DELETE FROM beanconqueror_methods'); // the pours tests' brewer
    expect(run('?tab=gear').gearPanel).toBeNull(); // no gear yet
    db.exec(`INSERT OR REPLACE INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('m1', 'V60', 'POUR OVER', '${today}'), ('m2', 'Kalita', 'POUR OVER', '${today}'), ('m3', 'Switch', 'POUR OVER', '${today}')`);
    const ins = db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, ground_coffee_g, rating, preparation_id, imported_at) VALUES (?, 15, 8, ?, ?)`);
    ins.run(`${today}T15:00:00.000Z`, 'm1', today);
    ins.run(`${today}T15:00:01.000Z`, 'm3', today);
    ins.run('2020-01-01T15:00:00.000Z', 'm2', today); // long unused: retired
    saveGearDetails(db, { kind: 'dripper', name: 'V60', values: { shape: 'Conical', material: 'Glass', size: '02' }, imageUrl: 'https://x/y.jpg' });
    const live = trophyCase(loadFacts(db).brews, gearArchive(db), today).filter((t) => !t.retired);
    const d = run('?tab=gear').gearPanel;
    expect(d.map((c: { key: string }) => c.key)).toEqual(live.map((t) => t.key));
    expect(d.map((c: { key: string }) => c.key)).toEqual(['dripper-switch', 'dripper-v60']); // no retired Kalita
    const v60 = d.find((c: { key: string }) => c.key === 'dripper-v60');
    expect(v60).toMatchObject({ name: 'V60', kind: 'dripper', rating: 8, brews: 1, grams: 15, specs: [['Shape', 'Conical'], ['Material', 'Glass']] });
    expect(v60.image).toMatchObject({ src: 'https://x/y.jpg' });
    expect(d.find((c: { key: string }) => c.key === 'dripper-switch')).toMatchObject({ image: null, specs: [] }); // no photo: still a card
    expect(run('?tab=gear&range=2025').gearPanel).toEqual(d);
    expect(run('?tab=overview').gearPanel).toBeNull();
  });

  it('names the brewers: the filter keeps the account\'s word, the boards follow the brews the filters leave', () => {
    seed([['2020-05-01', 15], ['2020-05-02', 15]]);
    const db = getDb();
    const m = db.prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES (?, ?, ?, ?)`);
    m.run('bw1', 'V60 - Cafec', 'POUR OVER', today);
    db.prepare(`UPDATE beanconqueror_brews SET preparation_id = 'bw1'`).run();
    expect(run().brewer.label).toBe('Dripper');
    expect(run().brewer.filterLabel).toBe('Dripper');
    m.run('bw2', 'Harbor Twin - Basket', 'ESPRESSO', today);
    db.prepare(`UPDATE beanconqueror_brews SET preparation_id = 'bw2' WHERE bc_created_at LIKE '%02T%'`).run();
    const d = run('?tab=overview&brewer=V60');
    expect(d.brewer.filterLabel).toBe('Brewing device'); // the filter's own word stays the account's while you pick
    expect(d.brewer.label).toBe('Dripper'); // only V60 brews are left
    expect(d.brewer.byName['Harbor Twin']).toBe('Machine');
    expect(run('?tab=overview&machine=harbor-twin').brewer.label).toBe('Machine');
    expect(run('?tab=overview').brewer.label).toBe('Brewing device');
    db.exec("UPDATE beanconqueror_brews SET preparation_id = NULL; DELETE FROM beanconqueror_methods WHERE id LIKE 'bw%'");
  });

  describe('brew type', () => {
    // V60 POUR OVER + Harbor Twin ESPRESSO, one brew each
    const seedTypes = () => {
      seed([['2020-05-01', 15], ['2020-05-02', 15]]);
      const db = getDb();
      db.exec("DELETE FROM beanconqueror_methods WHERE id LIKE 'bw%'");
      const m = db.prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES (?, ?, ?, ?)`);
      m.run('bw1', 'V60 - Cafec', 'POUR OVER', today);
      m.run('bw2', 'Harbor Twin - Basket', 'ESPRESSO', today);
      db.prepare(`UPDATE beanconqueror_brews SET preparation_id = 'bw1'`).run();
      db.prepare(`UPDATE beanconqueror_brews SET preparation_id = 'bw2' WHERE bc_created_at LIKE '%02T%'`).run();
    };
    it("Records' old brewer=<type> link: type= when the person has it, else dropped", () => {
      seedTypes();
      const to = (q: string) => { try { run(q); } catch (e) { return e as { status: number; location: string }; } };
      expect(to('?tab=records&brewer=espresso')).toMatchObject({ status: 307, location: '/users/tester/stats?tab=records&type=espresso' });
      expect(run('?tab=records&brewer=soup').explicit).toMatchObject({ type: undefined, brewer: undefined });
    });
    it('a brewer= name that is a machine or soup brewer redirects (307) to machine= / soupbrewer=; machine= leaves one group', () => {
      seedTypes();
      const db = getDb();
      db.prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('bw3', 'Ladle - Cloth', 'ESPRESSO', ?)`).run(today);
      setBrewerType(db, 'Ladle', 'soup');
      db.prepare(`UPDATE beanconqueror_brews SET preparation_id = 'bw3' WHERE preparation_id = 'bw1'`).run();
      const to = (q: string) => { try { run(q); } catch (e) { return e as { status: number; location: string }; } };
      expect(to('?brewer=Harbor%20Twin')).toMatchObject({ status: 307, location: '/users/tester/stats?machine=harbor-twin' });
      expect(to('?brewer=Ladle')).toMatchObject({ status: 307, location: '/users/tester/stats?soupbrewer=ladle' });
      expect(to('?machine=harbor-twin')).toBeUndefined();
      const d = run('?tab=brewing&range=all&dial=all&ratings=all&machine=harbor-twin');
      expect(d.brewFilters).toEqual({ machine: 'Harbor Twin' });
      expect(d.groups).toEqual(['espresso']);
      expect(d.brewOptions.drippers).toEqual([]);
    });
    it('a machine named like a type: brewer=espresso goes to machine=espresso', () => {
      seedTypes();
      getDb().prepare(`UPDATE beanconqueror_methods SET name = 'Espresso - Basket' WHERE id = 'bw2'`).run();
      const to = (q: string) => { try { run(q); } catch (e) { return e as { status: number; location: string }; } };
      expect(to('?brewer=Espresso')).toMatchObject({ status: 307, location: '/users/tester/stats?machine=espresso' });
    });
    it('gearBoards: only the boards the person has brews for; the dripper board needs a dripper-side brewer', () => {
      seed([['2020-05-01', 15]]);
      expect(run('?tab=leaderboards&range=all').gearBoards).toEqual([]); // no brewer named at all
      getDb().exec("INSERT OR REPLACE INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('bw1', 'V60', 'POUR OVER', '2020-01-01'); UPDATE beanconqueror_brews SET preparation_id = 'bw1'");
      expect(run('?tab=leaderboards&range=all').gearBoards).toEqual(['dripper']);
      seedTypes();
      expect(run('?tab=leaderboards&range=all').gearBoards).toEqual(['dripper', 'machine']);
    });
    const only = (style: string, type?: BrewerType) => {
      seed([['2020-05-01', 15], ['2020-05-02', 15]]);
      const db = getDb();
      db.exec("DELETE FROM beanconqueror_methods WHERE id LIKE 'bw%'");
      db.prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('bw1', 'Solo Brewer', ?, ?)`).run(style, today);
      if (type) setBrewerType(db, 'Solo Brewer', type);
      db.prepare(`UPDATE beanconqueror_brews SET preparation_id = 'bw1'`).run();
    };
    it('an espresso-only account has no dripper board, and the words never say Machine twice', () => {
      only('ESPRESSO');
      const d = run('?tab=leaderboards&range=all');
      expect(d.gearBoards).toEqual(['machine']);
      expect(d.brewer.dripperLabel).toBe('Dripper');
    });
    it('a soup-only account has no dripper board', () => {
      only('ESPRESSO', 'soup');
      expect(run('?tab=leaderboards&range=all').gearBoards).toEqual(['soupbrewer']);
    });
    it('a mixed account: type=espresso keeps the Dripper board and its word; all-pour-over drippers read Dripper', () => {
      seedTypes();
      const d = run('?tab=leaderboards&range=all&type=espresso');
      expect(d.gearBoards).toContain('dripper');
      expect(d.brewer.label).toBe('Machine');
      expect(d.brewer.dripperLabel).toBe('Dripper');
      expect(run('?tab=leaderboards&range=all').brewer.dripperLabel).toBe('Dripper');
    });
    it('type= narrows the whole tab; options need two types', () => {
      seedTypes();
      expect(run('?range=all&type=espresso').tiles.brews).toBe(1);
      expect(run('?range=all&type=espresso').brewFilters).toEqual({ type: 'espresso' });
      expect(run().brewOptions.types).toEqual(['pourover', 'espresso']);
    });
    it('a Dose band with no group= picks the one group that has it; with group= of another group it is dropped', () => {
      seed([['2020-05-01', 15], ['2020-05-02', 16], ['2020-05-03', 18], ['2020-05-04', 20]]);
      const db = getDb();
      db.exec("DELETE FROM beanconqueror_methods WHERE id LIKE 'bw%'");
      const m = db.prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES (?, ?, ?, ?)`);
      m.run('bw1', 'V60 - Cafec', 'POUR OVER', today);
      m.run('bw2', 'Harbor Twin - Basket', 'ESPRESSO', today);
      db.prepare(`UPDATE beanconqueror_brews SET preparation_id = 'bw1'`).run();
      db.prepare(`UPDATE beanconqueror_brews SET preparation_id = 'bw2' WHERE bc_created_at NOT LIKE '%01T%'`).run();
      const at = (q: string) => run(`?range=all&dial=all&ratings=all${q}`);
      expect(at('').group).toBe('espresso'); // most brews
      expect(at('&brewDose=15').group).toBe('filter');
      expect(at('&brewDose=15').brewFilters).toEqual({ brewDose: '15' });
      expect(at('&brewDose=15&group=espresso').brewFilters).toEqual({});
    });
    it('group: the picked one when present, else the one with most brews; type= leaves one, so no switch', () => {
      seedTypes();
      const at = (q = '') => run(`?tab=brewing&range=all&dial=all&ratings=all${q}`);
      expect([...at().groups].sort()).toEqual(['espresso', 'filter']);
      expect(at('&group=espresso').group).toBe('espresso');
      expect(at('&group=soup').group).toBe(at().group);
      expect(at('&type=espresso').groups).toEqual(['espresso']);
      expect(at('&type=espresso&group=filter').group).toBe('espresso');
      expect(at('&group=filter').brewing.thin).toBeDefined();
    });
  });
});

describe('/stats load with stats costs hidden', () => {
  const MONEY = /"(spend|spent|costPerBrew|tiedUp|avgBagCost|avgPpg|ppg|cost|plansPerMonth|avgPricePerG)":(?!null)/; // the top-level spend slot is null
  const hide = (on: boolean) => setCostHiding(getDb(), { all: on, backlog: false, stats: true });

  it('overview: no spend or cost per brew tiles or deltas; off brings them back', () => {
    seed([[addDays(today, -3), 15], [addDays(today, -2), 15]]);
    const q = '?range=7d&compare=1';
    expect(run(q).tiles).toHaveProperty('spend');
    hide(true);
    const d = run(q);
    expect(d.hideCosts).toBe(true);
    expect(d.tiles).not.toHaveProperty('spend');
    expect(d.tiles).not.toHaveProperty('costPerBrew');
    expect(d.deltas ?? {}).not.toHaveProperty('spend');
    expect(d.deltas ?? {}).not.toHaveProperty('costPerBrew');
    expect(d.tiles.brews).toBe(2);
    hide(false);
    expect(run(q).tiles).toHaveProperty('costPerBrew');
  });

  it('tab=spend opens the overview with no spend data, and the spend/ppg ranks fall back', () => {
    seed([[addDays(today, -3), 15]]);
    hide(true);
    const d = run('?tab=spend');
    expect(d.spend).toBeNull();
    expect(d.explicit.tab).toBeUndefined();
    expect(d.recent).not.toBeNull(); // the overview's Recent list
    expect(run('?tab=leaderboards&rank=spend').explicit.rank).toBeUndefined();
    expect(run('?tab=leaderboards&rank=ppg').boards).toBeTruthy();
    hide(false);
    expect(run('?tab=spend').spend).not.toBeNull();
  });

  it('on hand, leaderboards, records and insights carry no money figure', () => {
    seed([[addDays(today, -3), 15], [addDays(today, -2), 15]]);
    hide(true);
    for (const q of ['?tab=onhand', '?tab=leaderboards&range=all', '?tab=records&range=all', '?tab=insights&range=all', '?tab=overview&range=all']) {
      const json = JSON.stringify(run(q));
      expect(json, q).not.toMatch(MONEY);
    }
    expect(run('?tab=onhand').onHand.tiles).not.toHaveProperty('tiedUp');
    expect(run('?tab=records&range=all').records.sections.some((x: { key: string }) => x.key === 'money')).toBe(false);
    hide(false);
    expect(run('?tab=onhand').onHand.tiles).toHaveProperty('tiedUp');
    expect(run('?tab=records&range=all').records.sections.some((x: { key: string }) => x.key === 'money')).toBe(true);
  });

  it('the gear panel has no cost', () => {
    seed([[addDays(today, -3), 15]]);
    const db = getDb();
    db.exec(`INSERT OR REPLACE INTO beanconqueror_grinders (id, name, imported_at) VALUES ('gc', 'Costly Mill', '${today}')`);
    db.prepare(`UPDATE beanconqueror_brews SET mill_id = 'gc'`).run();
    saveGearDetails(db, { kind: 'grinder', name: 'Costly Mill', values: { brand: 'Acme', cost: 299 }, imageUrl: null });
    hide(true);
    expect(JSON.stringify(run('?tab=gear&range=all').gearPanel)).not.toContain('299');
  });
});

describe('/stats recap tiles with gear private (#326)', () => {
  it('carry no brewer name', () => {
    seed(Array.from({ length: 20 }, (_, i) => [`2020-05-${String(i + 1).padStart(2, '0')}`, 15] as [string, number]));
    seedBrewers(getDb());
    freezeIds(getDb(), 2020, ['top-dripper', 'total']); // top-dripper is in the tiles' headlines
    const tiles = (visible: string[]) => JSON.stringify((load({ url: new URL('http://localhost/stats?tab=recaps&range=all'), params: { username: 'tester' }, locals: { target: { visible: new Set(visible) } } } as never) as any).recaps);
    expect(tiles(['stats', 'recaps', 'gear'])).toContain('Leak');
    expect(tiles(['stats', 'recaps'])).not.toContain('Leak');
  });
});

describe('gear private', () => {
  const shut = { target: { visible: new Set(SECTIONS.filter((x) => x !== 'gear')) } };
  const open = { target: { visible: new Set(SECTIONS) } };
  const owner = { canSeePrivate: true, target: { visible: new Set(SECTIONS) } };
  const SHOWN = ['Leakgrinder', 'Leakburrs', 'Leakdripper', 'Leakfilter', 'Leakmachine', 'Leaksoup', 'Leakbasket', '7.7.7', '1234'];
  const UNSHOWN = ['Leakprofile', 'Leaktamper']; // in the facts, but no tab prints a shot profile or a tamper today
  const LEAKS = [...SHOWN, ...UNSHOWN];

  // Six bags, each brewed on a pour-over dripper (flow-controlling, on an anySpeed recipe), a machine and a soup brewer.
  function seedGear() {
    const db = getDb();
    setCostHiding(db, { all: false, backlog: false, stats: false });
    for (const t of ['beanconqueror_brew_tools', 'beanconqueror_method_tools', 'brew_pour_readings', 'brew_recipe_matches', 'beanconqueror_brews', 'beanconqueror_beans', 'coffees', 'beanconqueror_methods', 'beanconqueror_grinders', 'recipes', 'brewer_types', 'tool_kinds', 'main.gear_details'])
      db.exec(`DELETE FROM ${t}`);
    const method = db.prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES (?, ?, ?, ?)`);
    method.run('lp', 'Leakdripper - Leakfilter', 'POUR OVER', today);
    method.run('lm', 'Leakmachine', 'ESPRESSO', today);
    method.run('ls', 'Leaksoup', 'ESPRESSO', today);
    setBrewerType(db, 'Leaksoup', 'soup');
    const tool = db.prepare(`INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES (?, ?, ?)`);
    tool.run('tb', 'lp', 'Leakburrs');
    tool.run('tk', 'lm', 'Leakbasket');
    tool.run('tt', 'lm', 'Leaktamper');
    for (const [name, kind] of [['Leakburrs', 'burrs'], ['Leakbasket', 'basket'], ['Leaktamper', 'tamper']])
      db.prepare(`INSERT INTO tool_kinds (name, kind, updated_at) VALUES (?, ?, 'x')`).run(name, kind);
    db.prepare(`INSERT INTO beanconqueror_grinders (id, name, imported_at, has_adjustable_speed) VALUES ('lg', 'Leakgrinder', ?, 1)`).run(today);
    db.prepare(`INSERT INTO recipes (id, name, definition, created_at, updated_at) VALUES (1, 'Rcp', ?, 'x', 'x')`)
      .run(JSON.stringify({ v: 1, pours: [], pourCount: { min: 1, max: 9 }, drippers: ['Leakdripper'], anySpeed: true }));
    const reading = JSON.stringify({ v: 1, pours: [0, 1, 2].map((i) => ({ startS: i * 30, durationS: 10, grams: 50, avgGps: 5, peakGps: 8, speed: 'slow', bloom: i === 0, contactS: 30 })), swirls: [], tares: [], bloomCount: 1, bloomHoldS: 30, immersion: false, totalS: 140, drawdownS: 40 });
    let n = 0;
    for (let bag = 0; bag < 6; bag++) {
      const { id } = createCoffee(db, { roaster: `R${bag % 2}`, coffee_name: `C${bag}`, origin: 'Kenya', roast_level: bag % 2 ? 'Light' : 'Medium', processing: bag % 2 ? 'Natural' : 'Washed', amount_g: 250, cost: 25, roast_date: addDays(today, -200), frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null });
      db.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES (?, ?, ?, ?)`).run(`b${bag}`, `C${bag}`, today, id);
      for (let i = 0; i < 24; i++) {
        const brewId = ++n, uuid = `u-${brewId}`, m = (['lp', 'lp', 'lm', 'ls'] as const)[i % 4];
        const water = m === 'lp' ? 240 : 40;
        db.prepare(`INSERT INTO beanconqueror_brews (id, bc_created_at, bc_uuid, bean_id, preparation_id, mill_id, grind_setting, grind_speed_rpm, profile, ground_coffee_g, water_amount_g, beverage_quantity, brew_temperature, brew_time, rating, notes, imported_at)
          VALUES (?, ?, ?, ?, ?, 'lg', ?, 1234, ?, ?, ?, ?, ?, ?, ?, 'bright and sweet', ?)`)
          .run(brewId, `${addDays(today, -(150 - brewId))}T15:00:00.000Z`, uuid, `b${bag}`, m, i % 3 ? '7.7.7' : '7.7.6', m === 'lp' ? null : 'Leakprofile',
            m === 'lp' ? 15 : 18, water, water - 4, 90 + (i % 5), String(150 + i), 5 + ((i + bag) % 5), today);
        if (m === 'lm') for (const t of ['tk', 'tt']) db.prepare(`INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES (?, ?)`).run(uuid, t);
        if (i % 8 < 4) db.prepare(`INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES (?, 'tb')`).run(uuid);
        if (m !== 'lp') continue;
        db.prepare(`INSERT INTO brew_pour_readings (bc_uuid, detector_version, flow_uploaded_at, pattern, pour_count, bloom_count, swirl_count, low_confidence, immersion, reading, read_at) VALUES (?, 3, 'x', 'p', 3, 1, 0, 0, 0, ?, 'x')`).run(uuid, reading);
        if (i % 4 === 0) db.prepare(`INSERT INTO brew_recipe_matches (brew_id, recipe_id, how) VALUES (?, 1, 'match')`).run(brewId);
      }
    }
  }
  const text = (d: unknown) => JSON.stringify(d, (_k, v) => (v instanceof Map || v instanceof Set ? [...v] : v)).toLowerCase();
  // Every tab (Recaps is its own loader's business), once per brew group.
  const found = (locals: object) => {
    const hits = new Set<string>();
    for (const tab of TABS.filter((t) => t !== 'recaps'))
      for (const group of ['filter', 'espresso', 'soup']) {
        const json = text(run(`?tab=${tab}&group=${group}&range=all&dial=all&ratings=all`, locals));
        for (const name of LEAKS) if (json.includes(name.toLowerCase())) hits.add(`${name}`);
      }
    return LEAKS.filter((n) => hits.has(n));
  };
  const at = (q: string, locals: object) => {
    try { return run(q, locals); } catch (e) { const { status, location } = e as { status: number; location: string }; return { status, location }; }
  };

  it('no tab carries a gear name, grind setting or RPM; public Gear and the owner keep them', () => {
    seedGear();
    expect(found(shut)).toEqual([]);
    expect(found(open)).toEqual(SHOWN);
    expect(found(owner)).toEqual(SHOWN);
    for (const name of UNSHOWN) expect(text(loadFacts(getDb()).brews), name).toContain(name.toLowerCase());
    expect(run('?tab=gear', shut)).toMatchObject({ gearHidden: true, gear: null, gearPanel: null });
    expect(run('?tab=gear', open).gearHidden).toBe(false);
    expect(run('?tab=gear', {}).gearHidden).toBe(true); // no target: fails closed
  });

  it('a gear filter in the URL is ignored the same way, owned or made up', () => {
    seedGear();
    const owned = { grinder: 'leakgrinder', machine: 'leakmachine', soupbrewer: 'leaksoup', basket: 'leakbasket', burrs: 'leakburrs', brewer: 'Leakdripper', filter: 'Leakfilter', dripper: 'Leakdripper' };
    for (const [param, value] of Object.entries(owned)) {
      const q = (v: string) => `?tab=leaderboards&range=all&${param}=${v}`;
      expect(at(q(value), shut), param).toEqual(at(q('nope'), shut));
      expect(at(q(value), open), `${param} applies with public Gear`).not.toEqual(at(q('nope'), open));
    }
    expect(at('?brewer=soup', shut)).toEqual({ status: 307, location: '/users/tester/stats?type=soup' });
  });

  it('pour figures match the owner\'s: only the brewer name is missing', () => {
    seedGear();
    const q = '?tab=pours&range=all&dial=all&ratings=all';
    const theirs = structuredClone(run(q, owner).pours);
    expect(theirs.recipes.map((r: { dripper: string | null }) => r.dripper)).toContain('Leakdripper');
    for (const r of theirs.recipes) r.dripper = null;
    expect(run(q, shut).pours).toEqual(theirs);
  });

  it('a brewer= naming a private machine is ignored like a made-up one', () => {
    seedGear();
    const q = (v: string) => `?tab=leaderboards&range=all&brewer=${v}`;
    const theirs = at(q('Leakmachine'), shut);
    expect(theirs).toEqual(at(q('nope'), shut));
    expect(text(theirs)).not.toContain('leakmachine');
    expect(at(q('Leakmachine'), open)).toMatchObject({ status: 307, location: expect.stringContaining('machine=leakmachine') }); // public Gear: it moves to machine=
  });

  it('the owner gets the gear records, insight, panel and boards; a visitor gets none; first espresso brew stays', () => {
    seedGear();
    const keys = (locals: object) => (run('?tab=records&range=all&dial=all&ratings=all&group=filter', locals).records.sections as { tiles: { key: string }[] }[]).flatMap((s) => s.tiles.map((r) => r.key.split(':')[0]));
    for (const key of ['gearTour', 'grindFine', 'grindCoarse']) {
      expect(keys(owner), key).toContain(key);
      expect(keys(shut), key).not.toContain(key);
    }
    const insights = (locals: object) => text(run('?tab=insights&range=all', locals).insights);
    expect(insights(owner)).toContain('variablesmyth');
    expect(insights(shut)).not.toContain('variablesmyth');
    expect(run('?tab=gear&range=all', owner).gearPanel).not.toBeNull();
    expect(run('?tab=gear&range=all', shut).gearPanel).toBeNull();
    const boards = (locals: object) => run('?tab=leaderboards&range=all&dial=all&ratings=all', locals);
    const theirs = boards(shut), mine = boards(owner);
    for (const b of ['dripper', 'filter', 'grinder', 'burrs', 'machine', 'soupbrewer', 'basket']) {
      expect(mine.boards[b], b).not.toHaveLength(0);
      expect(theirs.boards[b], b).toHaveLength(0);
    }
    expect(theirs.gearBoards).toEqual([]);
    expect(text(run('?tab=milestones&range=all', shut).milestones)).toContain('first espresso brew');
  });
});
