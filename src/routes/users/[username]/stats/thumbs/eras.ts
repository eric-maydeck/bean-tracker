import { chartThumb } from '#lib/chartThumb.ts';
import { eraDefault } from '#lib/insightsUrl.ts';
import type { Eras } from '#lib/server/insights/lab.ts';
import { nameColors, seriesColors } from '../multiLine';
import type { ThumbCtx, ThumbFn } from '../thumbTypes';

const pct = (v: number) => `${v}%`; // UsageChart's format
// The page's choice: Lines (UsageChart's yMin 0) or the 100%-stacked bars.
function erasThumb(m: Eras | null | undefined, lines: boolean, colors: string[]) {
  if (!m) return null;
  return chartThumb(lines ? 'lines' : 'vbars', m.lines.map((l, i) => ({ label: l.label, values: l.values, color: colors[i] })), lines ? { yMin: 0, x: m.x, fmt: pct } : { stacked: true, x: m.x, fmt: pct });
}

export const ERAS_THUMBS: Record<string, ThumbFn> = {
  'gear-eras': (c: ThumbCtx) => {
    const g = c.data.gear, by = c.s.gearBy ?? eraDefault(c.data.brewOptions.drippers.length, c.data.brewOptions.machines.length, { dripper: !!g?.eras, machine: !!g?.machineEras });
    const m = g && (by === 'grinder' ? g.grinderEras : by === 'machine' ? g.machineEras : g.eras);
    const thumb = erasThumb(m, c.s.gearView === 'lines', seriesColors(m?.lines.map((l) => l.label) ?? []));
    return thumb && { title: 'Gear usage over time', thumb };
  },
  'water-eras': (c: ThumbCtx) => {
    const w = c.data.water, m = w?.eras;
    const col = m && nameColors(m.lines.map((l) => l.label), w.pairs);
    const thumb = erasThumb(m, c.s.waterView === 'lines', m?.lines.map((l) => col!.get(l.label) ?? 'var(--series-other)') ?? []);
    return thumb && { title: 'Water usage over time', thumb };
  }
};
