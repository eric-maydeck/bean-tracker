import { describe, it, expect } from 'vitest';
import { bandOf, groupEdges, doseBand, bloomRound, grindSteps, mineralOf, REST_LABELS, type LabVar } from './labBands';
import type { BrewFact } from './facts';

const brew = (o: Partial<BrewFact>): BrewFact => ({
  id: 0, coffeeId: 1, localTime: '', localDate: '2026-09-15', backfilled: false, dose: null, rating: null, roaster: null, origin: null,
  processGroup: 'Washed', roastLevel: null, roastShown: null, roastDegrees: null, decaf: false, brewer: null, brewerType: 'pourover', group: 'filter', waterG: null, ratio: null, grind: null,
  dripper: null, filter: null, water: null, waterProfile: null, restDays: null, costPerBrew: null, brewTimeSeconds: null,
  bloomSeconds: null, grinder: null, hasNote: false, brewIndex: 0, tempC: null, ...o
});
const label = (v: LabVar, o: Partial<BrewFact>, grinder?: string | null) => bandOf(v, brew(o), grinder)?.label ?? null;

describe('bandOf', () => {
  it('grind compares the brew\'s burr set, not only its grinder (#189)', () => {
    const b = brew({ grinder: 'G', grindOn: 'G, B', grind: '4.0' });
    expect([bandOf('grindExact', b, 'G, B')?.label, bandOf('grindExact', b, 'G'), bandOf('grindExact', brew({ grinder: 'G', grindOn: null, grind: '4.0' }), 'G')]).toEqual(['4.0', null, null]);
  });
  it('temp bands: every edge', () => {
    expect([89.9, 90, 92.9, 93, 94.9, 95, 99].map((t) => label('temp', { tempC: t }))).toEqual(
      ['< 90°C', '90–92°C', '90–92°C', '93–94°C', '93–94°C', '95+°C', '95+°C']);
  });
  it('exact temps: whole °C, half degrees round', () => {
    expect([91, 93.5, 85].map((t) => label('tempExact', { tempC: t }))).toEqual(['91°C', '94°C', '85°C']);
    expect(bandOf('tempExact', brew({ tempC: 88 }))!.order).toBe(88);
  });
  it('ratio, dose: every edge', () => {
    expect([15.4, 15.5, 16.5, 17.5].map((r) => label('ratio', { ratio: r }))).toEqual(['< 1:15.5', '1:15.5–16.5', '1:16.5–17.5', '1:17.5+']);
    expect([15.9, 16, 18, 20].map((d) => label('dose', { dose: d }))).toEqual(['< 16g', '16–18g', '18–20g', '20+g']);
  });
  it('GH: one band per exact value (whole ppm)', () => {
    const gh = (g: number) => bandOf('gh', brew({ waterProfile: { calcium: 1, magnesium: null, sodium: null, potassium: null, chloride: null, sulfate: null, gh: g, kh: 0 } }));
    expect([40, 59.6, 90].map((g) => gh(g)!.label)).toEqual(['40ppm', '60ppm', '90ppm']);
    expect(gh(70)!.order).toBe(70);
  });
  it('a distilled/RO profile (zero) counts with every figure 0; a blank one still drops out (#198)', () => {
    const z = { calcium: 0, magnesium: 0, sodium: 0, potassium: 0, chloride: 0, sulfate: 0, gh: 0, kh: 0 };
    expect(bandOf('gh', brew({ waterProfile: { ...z, zero: true } }))).toEqual({ label: '0ppm', order: 0 });
    expect(mineralOf('kh', brew({ waterProfile: { ...z, zero: true } }))).toBe(0);
    expect(mineralOf('calcium', brew({ waterProfile: { ...z, zero: true } }))).toBe(0);
    expect(bandOf('gh', brew({ waterProfile: z }))).toBeNull();
  });
  it('GH 0 is a real value (soft water with only sodium), not missing (#196)', () => {
    const b = bandOf('gh', brew({ waterProfile: { calcium: 0, magnesium: 0, sodium: 10, potassium: null, chloride: null, sulfate: null, gh: 0, kh: 0 } }));
    expect(b).toEqual({ label: '0ppm', order: 0 });
  });
  it('exact ratio and dose: nearest 0.5; exact time: nearest 5s', () => {
    expect([15.2, 15.3, 16, 16.74].map((r) => label('ratioExact', { ratio: r }))).toEqual(['1:15', '1:15.5', '1:16', '1:16.5']);
    expect(bandOf('ratioExact', brew({ ratio: 15.3 }))!.order).toBe(15.5);
    expect([15.2, 15.3, 18].map((d) => label('doseExact', { dose: d }))).toEqual(['15g', '15.5g', '18g']);
    expect(label('doseExact', { dose: 0 })).toBeNull();
    expect([92, 93, 125, 182].map((t) => label('timeExact', { brewTimeSeconds: t }))).toEqual(['1:30', '1:35', '2:05', '3:00']);
    expect(bandOf('timeExact', brew({ brewTimeSeconds: 93 }))!.order).toBe(95);
  });
  it('brew time: 15s bands, open ends', () => {
    expect([89, 90, 104, 105, 284, 285, 400].map((s) => label('time', { brewTimeSeconds: s }))).toEqual(
      ['< 1:30', '1:30–1:44', '1:30–1:44', '1:45–1:59', '4:30–4:44', '4:45+', '4:45+']);
  });
  it('rest: every edge, negatives excluded', () => {
    expect([0, 21, 22, 30, 31, 45, 46, 60, 61, 90, 91].map((d) => label('rest', { restDays: d }))).toEqual(
      ['0–21 d', '0–21 d', '22–30 d', '22–30 d', '31–45 d', '31–45 d', '46–60 d', '46–60 d', '61–90 d', '61–90 d', '91+ d']);
    expect(label('rest', { restDays: -2 })).toBeNull();
    expect(REST_LABELS).toHaveLength(6);
  });
  it('bloom rounding: within 2s of a multiple of 5 counts as it', () => {
    expect([30, 31, 32, 43, 44, 46, 59, 61, 40].map(bloomRound)).toEqual([30, 30, 30, 45, 45, 45, 60, 60, 40]);
  });
  it('bloom bands (on the rounded value) and exact', () => {
    expect([27, 28, 30, 42, 43, 45, 57, 58, 60, 90].map((s) => label('bloom', { bloomSeconds: s }))).toEqual(
      ['0–29s', '30–44s', '30–44s', '30–44s', '45–59s', '45–59s', '45–59s', '60s+', '60s+', '60s+']);
    expect([31, 44, 61, 50].map((s) => label('bloomExact', { bloomSeconds: s }))).toEqual(['30s', '45s', '60s', '50s']);
    expect(bandOf('bloomExact', brew({ bloomSeconds: 44 }))!.order).toBe(45);
  });
  it('brew number 1…9, 10+', () => {
    expect([1, 9, 10, 31].map((i) => label('brewNo', { brewIndex: i }))).toEqual(['#1', '#9', '#10+', '#10+']);
    expect(label('brewNo', { brewIndex: 0 })).toBeNull();
  });
  it('rpm: nearest 250, thousands separator, order = rounded value', () => {
    expect(bandOf('rpm', brew({ rpm: 762.5 }))).toEqual({ label: '~750 RPM', order: 750 });
    expect(label('rpm', { rpm: 1138 })).toBe('~1,250 RPM');
    expect(label('rpm', { rpm: null })).toBeNull();
  });
  it('zeros / not entered are excluded', () => {
    const none = brew({});
    for (const v of ['temp', 'tempExact', 'ratio', 'ratioExact', 'dose', 'doseExact', 'time', 'timeExact', 'bloom', 'bloomExact', 'rest', 'water', 'dripper', 'filter', 'gh'] as const)
      expect(bandOf(v, none)).toBeNull();
    expect(label('dose', { dose: 0 })).toBeNull();
  });
  it('grind bands: a.b.c → a.b.0 (range a.b.0 – a.b.9); plain numbers → half-number bands (4.5: 4.5 – 4.9); unknown formats exact', () => {
    const g = (grind: string) => label('grind', { grinder: 'G', grind }, 'G');
    const range = (grind: string) => bandOf('grind', brew({ grinder: 'G', grind }), 'G')!.range ?? null;
    expect(['1.3.0', '1.3.9', '1.4.5', '1.10.2'].map(g)).toEqual(['1.3.0', '1.3.0', '1.4.0', '1.10.0']);
    expect(['1.3.4', '0.9.0'].map(range)).toEqual(['1.3.0 – 1.3.9', '0.9.0 – 0.9.9']);
    expect(['4.5', '4.9', '5', '5.0', '5.4', '5.5', '6.2'].map(g)).toEqual(['4.5', '4.5', '5.0', '5.0', '5.0', '5.5', '6.0']);
    expect(['4.6', '5', '6.2'].map(range)).toEqual(['4.5 – 4.9', '5.0 – 5.4', '6.0 – 6.4']);
    expect(range('1.2.3.4')).toBeNull();
    expect(bandOf('grindExact', brew({ grinder: 'G', grind: '4.6' }), 'G')!.range).toBeUndefined(); // exact: one value, no range
    expect(g('1.2.3.4')).toBe('1.2.3.4');
    const o = (grind: string) => bandOf('grind', brew({ grinder: 'G', grind }), 'G')!.order;
    expect(o('1.3.9')).toBeLessThan(o('1.4.0'));
    expect(o('1.9.0')).toBeLessThan(o('1.10.0'));
    expect(o('4.9')).toBeLessThan(o('5'));
    expect(o('9.5')).toBeLessThan(o('10.0'));
  });
  it('exact grind: the raw setting; "5" and "5.0" are one value', () => {
    const g = (grind: string) => label('grindExact', { grinder: 'G', grind }, 'G');
    expect(['1.4.5', '5', '5.0', '6.2'].map(g)).toEqual(['1.4.5', '5.0', '5.0', '6.2']);
  });
  it('grind never mixed across grinders', () => {
    expect(label('grindExact', { grinder: 'A4Z', grind: '1.4.0' }, 'A4Z')).toBe('1.4.0');
    expect(label('grind', { grinder: 'ZP6', grind: '6.2' }, 'A4Z')).toBeNull();
    expect(label('grind', { grinder: null, grind: '1.4.0' }, null)).toBeNull();
    expect(label('grind', { grinder: 'A4Z', grind: '1..4' }, 'A4Z')).toBeNull(); // malformed
    expect(bandOf('grindExact', brew({ grinder: 'A4Z', grind: '1.4.0' }), 'A4Z')!.order).toBeLessThan(
      bandOf('grindExact', brew({ grinder: 'A4Z', grind: '1.4.5' }), 'A4Z')!.order);
  });
  it('categorical: water, dripper, filter', () => {
    expect(label('water', { water: 'Lotus' })).toBe('Lotus');
    expect(label('dripper', { dripper: 'V60' })).toBe('V60');
    expect(label('filter', { filter: 'Abaca' })).toBe('Abaca');
  });
});

describe('mineralOf', () => {
  const w = { calcium: 10, magnesium: 15, sodium: 0, potassium: 7.5, chloride: null, sulfate: 20.04, gh: 86.7, kh: 9.6 };
  it('mg/L to 0.1, hardness whole ppm, ratios to 0.01; 0 is a real value', () => {
    const m = (k: Parameters<typeof mineralOf>[0]) => mineralOf(k, brew({ waterProfile: w }));
    expect([m('calcium'), m('sulfate'), m('sodium'), m('gh'), m('kh'), m('mgca'), m('mgk')]).toEqual([10, 20, 0, 87, 10, 1.5, 2]);
    expect(m('chloride')).toBeNull();
  });
  it('ratios need a non-zero denominator; no profile → null', () => {
    expect(mineralOf('mgca', brew({ waterProfile: { ...w, calcium: 0 } }))).toBeNull();
    expect(mineralOf('calcium', brew({}))).toBeNull();
  });
});

describe('grindSteps (M-6: no step skipped inside the range)', () => {
  it('A4Z bands: every a.b step from lowest to highest, across the a boundary', () => {
    expect(grindSteps(['1.1.0', '0.8.0']))?.toEqual(['0.8.0', '0.9.0', '1.0.0', '1.1.0'].map((l) => expect.objectContaining({ label: l, range: `${l.slice(0, -2)}.0 – ${l.slice(0, -2)}.9` })));
  });
  it('half-number bands: every 0.5 step', () => {
    expect(grindSteps(['6.0', '5.0'])!.map((b) => [b.label, b.range])).toEqual([['5.0', '5.0 – 5.4'], ['5.5', '5.5 – 5.9'], ['6.0', '6.0 – 6.4']]);
  });
  it('ordered like bandOf; nothing outside the range; other forms left alone', () => {
    const s = grindSteps(['1.3.0', '1.5.0'])!;
    expect(s.map((b) => b.order)).toEqual([...s.map((b) => b.order)].sort((a, b) => a - b));
    expect(s).toHaveLength(3);
    expect(grindSteps(['1.3.4', '1.5.0'])).toBeNull();
    expect(grindSteps([])).toEqual([]);
  });
});

describe('doseBand edges', () => {
  it('slugs at the cut points', () => {
    const got = [10.99, 11, 13.4, 13.5, 16.4, 16.5, 18.5, 18.9, 19, 20.9, 21, 0, null].map(doseBand);
    expect(got).toEqual(['lt12', '12', '12', '15', '15', '18', '18', '18', '20', '20', 'gt20', null, null]);
  });
});

describe('groupEdges and per-group bands', () => {
  const espresso = (o: Partial<BrewFact>) => brew({ group: 'espresso', ...o });
  it('tertiles of the group, rounded to the step', () => {
    const rows = [17, 18, 18, 19, 20, 21].map((dose) => espresso({ dose }));
    expect(groupEdges(rows, 'espresso').dose).toEqual([18, 19.5]);
    expect(groupEdges([...rows, brew({ dose: 99 })], 'espresso').dose).toEqual([18, 19.5]); // other groups ignored
    expect(groupEdges(rows, 'filter')).toEqual({});
  });
  it('equal values give one band', () => {
    const rows = [18, 18, 18].map((dose) => espresso({ dose }));
    expect(groupEdges(rows, 'espresso').dose).toEqual([]);
    expect(bandOf('dose', rows[0], null, groupEdges(rows, 'espresso'))!.label).toBe('All');
  });
  it('labels follow the edges', () => {
    const l = (v: LabVar, edges: object, o: Partial<BrewFact>) => bandOf(v, brew(o), null, edges)!.label;
    expect([17, 18, 19.5].map((dose) => l('dose', { dose: [18, 19.5] }, { dose }))).toEqual(['< 18g', '18–19.5g', '19.5+g']);
    expect([1.9, 2, 2.3].map((ratio) => l('ratio', { ratio: [2, 2.3] }, { ratio }))).toEqual(['< 1:2', '1:2–2.3', '1:2.3+']);
    expect([90, 92, 94].map((tempC) => l('temp', { temp: [92, 94] }, { tempC }))).toEqual(['< 92°C', '92–93°C', '94+°C']);
    expect([20, 25, 35].map((brewTimeSeconds) => l('time', { time: [25, 30] }, { brewTimeSeconds }))).toEqual(['< 0:25', '0:25–0:29', '0:30+']);
    expect([91, 92, 93].map((tempC) => l('temp', { temp: [92, 93] }, { tempC }))).toEqual(['< 92°C', '92°C', '93+°C']); // a one-degree band is that degree
    expect(l('doseExact', { dose: [18, 19.5] }, { dose: 17 })).toBe('17g'); // exact ignores edges
    expect(l('ratio', {}, { ratio: 16 })).toBe('1:15.5–16.5');
  });
});
