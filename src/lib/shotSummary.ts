import { brewGroup } from './insightsUrl';
import type { BrewerType } from './insightsUrl';

export const r1 = (n: number) => n.toFixed(1);

// "18g → 36.4g (1:2.0) in 28s" for espresso and soup brews with a dose and a yield; null otherwise (pour-over lines don't change).
export function shotSummary(b: { brewerType: BrewerType; dose: number | null; yieldG?: number | null; ratio: number | null; brewTimeSeconds: number | null }): string | null {
  if (brewGroup(b.brewerType) === 'filter' || !b.dose || !b.yieldG) return null;
  const n = (x: number) => `${+x.toFixed(1)}g`;
  const ratio = b.ratio ? ` (1:${r1(b.ratio)})` : '';
  return `${n(b.dose)} → ${n(b.yieldG)}${ratio}${b.brewTimeSeconds ? ` in ${Math.round(b.brewTimeSeconds)}s` : ''}`;
}
