// A shot's curve facts and chart series (#190), from the stored 0.05s weight and pressure grids (bcFlow.ts).
// Only for espresso and soup: the weight is what reached the cup.
import { FLOW_STEP_MS } from './bcFlow';

const PER_S = 1000 / FLOW_STEP_MS;
// A weight step over this (20g/s) is not liquid arriving: a tare, a cup lifted or set down.
const MAX_STEP_G = 1;
const IDLE_BAR = 0.2; // a sensor that never gets past this measured nothing
const PRE_MIN_S = 2.5; // the shortest flat low stretch counted as a pre-infusion
const POINTS = 60;

export interface CurveFacts {
  peakBar: number | null;
  peakAtS: number | null;
  afterShare: number | null; // pressure at the end of the hold (before the pump-off drop) as a share of the peak
  midShare: number | null; // the same halfway between reaching half the peak and the end of the hold
  preS: number | null; // a low-pressure start: its length and level
  preBar: number | null;
  avgFlow: number | null; // g/s between 5% and 95% of the final weight
}
// Chart series, `dt` seconds apart from 0; a series ends where its data does.
export interface ShotSeries { dt: number; w: number[]; f: number[]; p?: number[] }

const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
const smooth = (xs: number[], half: number) => {
  const sum = [0];
  for (const x of xs) sum.push(sum[sum.length - 1] + x);
  return xs.map((_, i) => {
    const a = Math.max(0, i - half), b = Math.min(xs.length, i + half + 1);
    return (sum[b] - sum[a]) / (b - a);
  });
};

/** Grams gained in the cup (a 5-point median drops one-sample spikes; impossible steps count as nothing) and g/s over 1s. */
export function cupCurve(g: number[]): { gained: number[]; flow: number[] } {
  const m = g.map((_, i) => {
    const w = g.slice(Math.max(0, i - 2), i + 3).sort((a, b) => a - b);
    return Math.max(0, w[w.length >> 1]);
  });
  let acc = 0;
  const net = m.map((x, i) => (acc += i && Math.abs(x - m[i - 1]) <= MAX_STEP_G ? x - m[i - 1] : 0));
  const h = PER_S / 2;
  const flow = net.map((_, i) => {
    const a = Math.max(0, i - h), b = Math.min(net.length - 1, i + h);
    return b > a ? Math.max(0, (net[b] - net[a]) / ((b - a) / PER_S)) : 0;
  });
  let max = 0;
  return { gained: net.map((x) => (max = Math.max(max, x))), flow };
}

function avgFlowOf(gained: number[]): number | null {
  const final = gained.at(-1) ?? 0;
  if (final < 2) return null;
  const a = gained.findIndex((x) => x >= 0.05 * final), b = gained.findIndex((x) => x >= 0.95 * final);
  return b > a ? round((gained[b] - gained[a]) / ((b - a) / PER_S)) : null;
}

// The end of the hold: the knee of the final drop, the point farthest above the straight line from the peak to the end.
// No such knee (the recording stopped mid-hold): the last point.
function holdEnd(s: number[], peakAt: number): number {
  const last = s.length - 1;
  let at = last, far = 0.05 * s[peakAt];
  for (let i = peakAt; i < last; i++) {
    const d = s[i] - (s[peakAt] + ((s[last] - s[peakAt]) * (i - peakAt)) / (last - peakAt));
    if (d > far) (far = d), (at = i);
  }
  return at;
}

// The first flat stretch at a low level (under 60% of the peak) before the main rise, and where the rise leaves it.
// ponytail: a soak with the pressure released to 0 isn't seen; it needs the pump-on signal BQ doesn't upload.
function preInfusion(s: number[], peak: number): { preS: number; preBar: number } | null {
  const rise = s.findIndex((x) => x >= 0.8 * peak), floor = Math.max(0.1, 0.1 * peak);
  for (let i = 0; i < rise; i++) {
    let lo = s[i], hi = s[i], sum = 0, j = i;
    for (; j < rise; j++) {
      lo = Math.min(lo, s[j]);
      hi = Math.max(hi, s[j]);
      if (lo < floor || hi > 0.6 * peak || hi - lo > 0.08 * peak) break;
      sum += s[j];
    }
    if (j - i < PRE_MIN_S * PER_S) continue;
    const level = sum / (j - i);
    const up = s.findIndex((x, k) => k >= j && x > level + 0.1 * peak);
    return { preS: round(up / PER_S, 1), preBar: round(level) };
  }
  return null;
}

export function curveFacts(g: number[], p: number[] | null): CurveFacts {
  const facts: CurveFacts = { peakBar: null, peakAtS: null, afterShare: null, midShare: null, preS: null, preBar: null, avgFlow: avgFlowOf(cupCurve(g).gained) };
  const s = smooth(p ?? [], PER_S / 4);
  const peakAt = s.reduce((m, x, i) => (x > s[m] ? i : m), 0);
  const peak = s[peakAt] ?? 0;
  if (peak < IDLE_BAR) return facts;
  const end = holdEnd(s, peakAt);
  const half = s.findIndex((x) => x >= peak / 2);
  return {
    ...facts,
    peakBar: round(peak),
    peakAtS: round(peakAt / PER_S, 1),
    afterShare: round(s[end] / peak),
    midShare: round(s[Math.round((half + end) / 2)] / peak),
    ...preInfusion(s, peak)
  };
}

export type AfterPeak = 'Holds' | 'Declines' | 'Ramps up';
export const afterPeak = (c: Pick<CurveFacts, 'afterShare' | 'midShare'>): AfterPeak | null =>
  c.afterShare === null ? null : c.afterShare < 0.9 ? 'Declines' : c.midShare !== null && c.midShare < 0.85 ? 'Ramps up' : 'Holds';

/** About 60 points per line, for the chart in a tip (Recent sends up to 50 brews). */
export function shotSeries(g: number[], p: number[] | null): ShotSeries {
  const { gained, flow } = cupCurve(g);
  const bar = p && smooth(p, PER_S / 4);
  const n = Math.max(gained.length, bar?.length ?? 0);
  const step = Math.max(1, (n - 1) / (POINTS - 1));
  const pick = (xs: number[], d: number) => {
    const out: number[] = [];
    for (let k = 0; Math.round(k * step) < xs.length; k++) out.push(round(xs[Math.round(k * step)], d));
    return out;
  };
  return { dt: round(step / PER_S, 3), w: pick(gained, 1), f: pick(flow, 1), ...(bar && { p: pick(bar, 1) }) };
}
