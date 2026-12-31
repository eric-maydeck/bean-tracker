import { describe, expect, it, vi } from 'vitest';
import { afterPeak, cupCurve, curveFacts, shotSeries } from './shotCurve';
import { compactFlow, expandFlow, expandPressure } from './bcFlow';
import { mockEspressoDetailed } from './fixtures/beanconqueror/mockEspresso';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createDb } from './db';
import { parseShot, saveShot } from './visualizerUpload';
import { readStale } from './pourReadings';
import { loadFacts } from './insights/facts';
import { brewTip, recentExtra } from './insights/recentTips';

// 0.05s grids.
const grid = (seconds: number, f: (t: number) => number) => Array.from({ length: seconds * 20 + 1 }, (_, i) => f(i / 20));
const pour = (t: number) => Math.max(0, t - 5) * 1.5; // 1.5g/s from 5s; 37.5g at 30s

describe('cupCurve', () => {
  it('reads the flow from the weight', () => {
    const { flow, gained } = cupCurve(grid(30, pour));
    expect(flow[0]).toBe(0);
    expect(flow[20 * 15]).toBeCloseTo(1.5);
    expect(gained.at(-1)).toBeCloseTo(37.5, 0);
  });
  it.each([
    ['a cup lifted at the end', (t: number) => (t > 29.5 ? -20 : pour(t))],
    ['a tare reset', (t: number) => (t < 15 ? pour(t) : pour(t) - 15)],
    ['one-sample spikes', (t: number) => pour(t) + (t === 10 || t === 20 ? 40 : 0)],
    ['a cup set down on the scale', (t: number) => (t < 2 ? 0 : 250 + pour(t))]
  ])('survives %s', (_, f) => {
    const { flow, gained } = cupCurve(grid(30, f));
    expect(Math.min(...flow)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...flow)).toBeLessThan(2);
    expect(gained.at(-1)).toBeGreaterThan(35);
    expect(gained.at(-1)).toBeLessThan(39);
  });
});

describe('curveFacts', () => {
  const flat = grid(30, (t) => (t < 4 ? (t / 4) * 9 : t < 26 ? 9 : 9 * (1 - (t - 26) / 4)));
  it('peak, hold and average flow', () => {
    const c = curveFacts(grid(30, pour), flat);
    expect(c.peakBar).toBeCloseTo(9, 1);
    expect(c.peakAtS).toBeGreaterThanOrEqual(3.5);
    expect(afterPeak(c)).toBe('Holds');
    expect(c.preS).toBeNull();
    expect(c.avgFlow).toBeCloseTo(1.5, 1);
  });
  it('declining, ramping and pre-infused shots', () => {
    expect(afterPeak(curveFacts([], grid(30, (t) => (t < 4 ? (t / 4) * 9 : t < 26 ? 9 - (t - 4) * 0.2 : 0))))).toBe('Declines');
    expect(afterPeak(curveFacts([], grid(30, (t) => (t < 2 ? t * 1.5 : 3 + ((t - 2) / 28) * 6))))).toBe('Ramps up');
    const pre = curveFacts([], grid(30, (t) => (t < 1 ? 2 * t : t < 7 ? 2 : t < 9 ? 2 + (t - 7) * 3.5 : 9)));
    expect(pre.preS).toBeCloseTo(7.4, 0);
    expect(pre.preBar).toBeCloseTo(2, 1);
  });
  it('one noisy sample is not the peak', () => {
    expect(curveFacts([], flat.map((x, i) => (i === 300 ? 14 : x))).peakBar).toBeLessThan(9.6);
  });
  it('no pressure, or an idle sensor: no pressure facts', () => {
    for (const p of [null, grid(30, () => 0.1)]) {
      const c = curveFacts(grid(30, pour), p);
      expect([c.peakBar, c.afterShare, c.preS, afterPeak(c)]).toEqual([null, null, null, null]);
      expect(c.avgFlow).not.toBeNull();
    }
  });
  it('agrees with the mock families', () => {
    const { flowFiles, families } = mockEspressoDetailed('full');
    const n = { Holds: [0, 0], Declines: [0, 0], pre: [0, 0], noPre: [0, 0] };
    for (const [uuid, family] of Object.entries(families)) {
      const c = compactFlow(JSON.parse(flowFiles[`${uuid}_flow_profile.json`]));
      if (!c?.p) continue; // the pressure-only orphan
      const facts = curveFacts(expandFlow(c).g, expandPressure(c.p));
      const want = /flat|steady/.test(family) ? 'Holds' : /gentle|steep/.test(family) ? 'Declines' : null;
      if (want) (n[want][1]++, afterPeak(facts) === want && n[want][0]++);
      const k = family === 'pre-infusion' ? 'pre' : 'noPre';
      n[k][1]++;
      if ((facts.preS !== null) === (k === 'pre')) n[k][0]++;
    }
    console.log('mock family agreement', n);
    for (const [ok, all] of [n.Holds, n.Declines, n.pre]) {
      expect(all).toBeGreaterThan(0);
      expect(ok / all).toBeGreaterThanOrEqual(0.9);
    }
    expect(n.noPre[0] / n.noPre[1]).toBeGreaterThanOrEqual(0.9);
  });
});

describe('shotSeries', () => {
  it('about 60 points, each line ending with its data', () => {
    const s = shotSeries(grid(30, pour), grid(40, () => 9));
    expect(s.p).toHaveLength(60);
    expect(s.w.length).toBeGreaterThan(40);
    expect(s.w.length).toBeLessThan(50);
    expect(s.dt * 59).toBeCloseTo(40, 0);
    expect(shotSeries(grid(1, pour), null)).not.toHaveProperty('p');
  });
});

describe('storing an uploaded shot', () => {
  const UUID = '0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0';
  // BQ's "<second>.<index>" labels, four samples a second.
  const series = (field: string, f: (t: number) => number) =>
    Array.from({ length: 30 * 4 }, (_, i) => ({ brew_time: `${Math.floor(i / 4)}.${i % 4}`, [field]: f(i / 4) }));
  const upload = (bar?: number) => parseShot({
    application: 'BEANCONQUEROR', brew: { config: { uuid: UUID } },
    brewFlow: { weight: series('actual_smoothed_weight', pour), ...(bar !== undefined && { pressureFlow: series('actual_pressure', (t) => (t < 0.5 ? -0.3 : bar)) }) }
  });
  const dbWith = (style: string) => {
    const db = createDb(':memory:');
    db.prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('m', 'M', ?, 'x')`).run(style);
    db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bc_uuid, preparation_id, has_flow_profile, imported_at) VALUES ('2026-01-01T08:00:00.000Z', ?, 'm', 1, 'x')`).run(UUID);
    return db;
  };
  const stored = (db: ReturnType<typeof createDb>) => (db.prepare(`SELECT pressure FROM beanconqueror_brew_flows`).get() as { pressure: string | null }).pressure;
  const tip = (db: ReturnType<typeof createDb>) => {
    const [b] = loadFacts(db).brews;
    return brewTip(b, 'N', undefined, {}, recentExtra(db, [b.id], [], false).brews.get(b.id));
  };

  it('keeps pressure on the 0.05s grid in 0.01bar, negatives 0, and a re-upload overwrites it', () => {
    const p = upload(9).flow.p!;
    expect(expandPressure(p).slice(0, 2)).toEqual([0, 0]);
    expect(expandPressure(p).at(-1)).toBe(9);
    expect(p).toHaveLength(upload(9).flow.w.length);
    const db = dbWith('ESPRESSO');
    saveShot(db, upload(9));
    saveShot(db, upload(6));
    expect(stored(db)).toBe(JSON.stringify(upload(6).flow.p));
    saveShot(db, upload());
    expect(stored(db)).toBeNull();
  });
  it('a shot: facts on the brew, and a Curve group and chart in its tip', () => {
    const db = dbWith('ESPRESSO');
    saveShot(db, upload(9));
    expect(loadFacts(db).brews[0].curve).toMatchObject({ peakBar: 9, preS: null });
    const t = tip(db);
    expect(t.groups!.find((g) => g.title === 'Curve')!.rows).toEqual([['Peak pressure', '9 bar'], ['After the peak', 'Holds'], ['Average flow', '1.5g/s']]);
    expect(t.chart!.p!.length).toBe(t.chart!.w.length);
  });
  it('without pressure: flow and weight only', () => {
    const db = dbWith('ESPRESSO');
    saveShot(db, upload());
    expect(tip(db).groups!.find((g) => g.title === 'Curve')!.rows).toEqual([['Average flow', '1.5g/s']]);
    expect(tip(db).chart).not.toHaveProperty('p');
  });
  it('a pour-over gets no facts, chart or group', () => {
    const db = dbWith('POUR OVER');
    saveShot(db, upload(9));
    expect(loadFacts(db).brews[0].curve).toBeNull();
    expect(tip(db).chart).toBeUndefined();
    expect(tip(db).groups!.map((g) => g.title)).not.toContain('Curve');
  });
  it('an unreadable pressure series keeps the pour reading', () => {
    const db = dbWith('ESPRESSO');
    saveShot(db, upload(9));
    db.prepare(`UPDATE beanconqueror_brew_flows SET pressure = '[1,'`).run();
    db.prepare(`UPDATE brew_pour_readings SET detector_version = 0`).run();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(readStale(db)).toBe(1);
    warn.mockRestore();
    expect(db.prepare(`SELECT curve FROM brew_pour_readings`).get()).toEqual({ curve: null });
    expect(tip(db).chart).toBeUndefined();
  });
  it('adds the new columns to an older database', () => {
    const dir = mkdtempSync(join(tmpdir(), 'curve-'));
    try {
      const file = join(dir, 'a.db');
      createDb(file).close();
      const old = new DatabaseSync(file);
      old.exec('ALTER TABLE beanconqueror_brew_flows DROP COLUMN pressure; ALTER TABLE brew_pour_readings DROP COLUMN curve');
      old.close();
      const db = createDb(file);
      expect(db.prepare('SELECT pressure FROM beanconqueror_brew_flows').all()).toEqual([]);
      expect(db.prepare('SELECT curve FROM brew_pour_readings').all()).toEqual([]);
      db.close();
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});
