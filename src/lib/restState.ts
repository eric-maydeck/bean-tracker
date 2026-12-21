// The coffee page's Freshness tile. The state comes from the server's `rest_state` (urgency.ts windowState: days since roast against
// the roaster's rest window, null for an archived coffee or without a window), refined by drink_before for "Far past peak"; the bar's
// segments use the same window, so the marker and the word always agree.
export type RestState = 'Not ready yet' | 'Ready to drink now' | 'Past peak' | 'Far past peak';

// The server's REST_STATE labels (urgency.ts; a test pins them). Not imported: that file is server-only.
const BY_SERVER: Record<string, RestState> = { 'Before rest window': 'Not ready yet', 'In rest window': 'Ready to drink now', 'Past rest window': 'Past peak' };

// Past the window (rest_days_high) is "Past peak"; after drink_before (the window's end plus a 7-day grace week) it is "Far past peak".
export function restWord(c: { rest_state?: string | null; drink_before?: string | null }, today: string): RestState | null {
  const w = c.rest_state ? BY_SERVER[c.rest_state] : undefined;
  if (!w) return null;
  return w === 'Past peak' && c.drink_before && daysUntil(c.drink_before, today) < 0 ? 'Far past peak' : w;
}

export type Segment = { state: RestState; pct: number };

// The bar runs over days since roast: Not ready yet to the window's start (rest_days_low), Ready to drink now to its end
// (rest_days_high), Past peak for the 7-day grace week, then a Far past peak tail of 15% of the window's end (at least a week).
// marker: today's place on it, capped at the end. Null without a roast date or BOTH rest values: with one end the server has no
// window either (no word), so there is nothing to draw.
export function freshness(c: { days_since_roast: number | null; rest_days_low: number | null; rest_days_high: number | null }): { segments: Segment[]; marker: number } | null {
  if (c.days_since_roast == null || c.rest_days_low == null || c.rest_days_high == null) return null;
  const a = c.rest_days_low;
  const b = Math.max(a, c.rest_days_high);
  const end = b + 7 + Math.max(7, Math.round(b * 0.15));
  const cuts: [RestState, number, number][] = [['Not ready yet', 0, a], ['Ready to drink now', a, b], ['Past peak', b, b + 7], ['Far past peak', b + 7, end]];
  return {
    segments: cuts.filter(([, from, to]) => to > from).map(([state, from, to]) => ({ state, pct: ((to - from) / end) * 100 })),
    marker: Math.max(0, Math.min(100, (c.days_since_roast / end) * 100))
  };
}

// Whole days from today to a date (ISO strings), negative once past.
export const daysUntil = (iso: string, today: string): number => Math.round((Date.parse(iso) - Date.parse(today)) / 86_400_000);

// The urgency number shows only with a real rest window (without one the rating is a placeholder -100); a drank coffee's "Done" always shows.
export const showsUrgency = (c: { days_since_roast: number | null; rest_days_low: number | null; rest_days_high: number | null; urgency_rating?: number | 'Done' }): boolean =>
  c.urgency_rating === 'Done' || (c.days_since_roast != null && c.rest_days_low != null && c.rest_days_high != null);

// The line under the bar, from days since roast against the peak window (rest_days_low..rest_days_high).
export function drinkNote(c: { days_since_roast: number | null; rest_days_low: number | null; rest_days_high: number | null }): string | null {
  const d = c.days_since_roast, lo = c.rest_days_low, hi = c.rest_days_high;
  if (d == null || lo == null || hi == null) return null;
  const days = (k: number) => `${k} ${k === 1 ? 'day' : 'days'}`;
  if (d < lo) return `${days(lo - d)} until peak window`;
  if (d === hi) return 'Last day of peak window';
  if (d < hi) return `${days(hi - d)} remaining of peak window`;
  return `${days(d - hi)} past peak window`;
}

// Roast level to one of five light-to-dark steps from its degrees_of_roast (0 Green .. 5 Dark in halves; schema.ts): the whole degree,
// so Nordic and Light are 2, Light/Medium and Medium/Light 3, Medium and Medium/Dark 4, Dark 5; 1..5, null when unknown.
export const roastStep = (degrees: number | null | undefined): number | null => (degrees == null ? null : Math.max(1, Math.min(5, Math.floor(degrees))));
