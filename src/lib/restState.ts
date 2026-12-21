// The coffee page's Freshness tile: the state word from the coffee's own Drink after / Drink before dates (ISO strings compare as
// text), and the segmented bar's geometry from the rest window.
export type RestState = 'Resting' | 'Ready' | 'Drink soon' | 'Past best';

// "Drink soon" starts where the urgency color scale passes its midpoint (rating 50, green to amber); urgency.ts defines nothing
// called "drink soon", and the scale is what the old Urgency tile colored by.
export const DRINK_SOON_FROM = 50;

export function restState(
  c: { days_since_roast: number | null; drink_after: string | null; drink_before: string | null; urgency_rating?: number | 'Done' },
  today: string
): RestState | null {
  if (c.days_since_roast == null || (!c.drink_after && !c.drink_before)) return null;
  if (c.drink_after && today < c.drink_after) return 'Resting';
  if (c.drink_before && today > c.drink_before) return 'Past best';
  return typeof c.urgency_rating === 'number' && c.urgency_rating >= DRINK_SOON_FROM ? 'Drink soon' : 'Ready';
}

export type Segment = { state: RestState; pct: number };

// The bar runs over days since roast: Resting to Drink after, Ready, Drink soon (the last half of the urgency ramp, which urgency.ts
// runs over at most 130 days) up to Drink before (high + 7 days), then a Past best tail of 15% of that (at least a week).
// marker: today's place on it, capped at the end. Null without a roast date or both rest values.
export function freshness(c: { days_since_roast: number | null; rest_days_low: number | null; rest_days_high: number | null }): { segments: Segment[]; marker: number } | null {
  if (c.days_since_roast == null || c.rest_days_low == null || c.rest_days_high == null) return null;
  const a = c.rest_days_low;
  const b = Math.max(a, c.rest_days_high) + 7;
  const soon = a + Math.min(b - a, 130) / 2;
  const end = b + Math.max(7, Math.round(b * 0.15));
  const cuts: [RestState, number, number][] = [['Resting', 0, a], ['Ready', a, soon], ['Drink soon', soon, b], ['Past best', b, end]];
  return {
    segments: cuts.filter(([, from, to]) => to > from).map(([state, from, to]) => ({ state, pct: ((to - from) / end) * 100 })),
    marker: Math.max(0, Math.min(100, (c.days_since_roast / end) * 100))
  };
}

// Whole days from today to a date (ISO strings), negative once past.
export const daysUntil = (iso: string, today: string): number => Math.round((Date.parse(iso) - Date.parse(today)) / 86_400_000);
