// The coffee page's Freshness tile. The state comes from the server's `rest_state` (urgency.ts windowState: days since roast against
// the roaster's rest window, null for an archived coffee or without a window), refined by the urgency rating; the bar's segments
// use the same window, so the marker and the word always agree.
export type RestState = 'Resting' | 'Ready' | 'Drink soon' | 'Past best';

// "Drink soon" starts where the urgency color scale passes its midpoint (rating 50, green to amber); urgency.ts defines nothing
// called "drink soon", and the scale is what the old Urgency tile colored by.
export const DRINK_SOON_FROM = 50;

// The server's REST_STATE labels (urgency.ts; a test pins them). Not imported: that file is server-only.
const BY_SERVER: Record<string, RestState> = { 'Before rest window': 'Resting', 'In rest window': 'Ready', 'Past rest window': 'Past best' };

export function restWord(c: { rest_state?: string | null; urgency_rating?: number | 'Done' }): RestState | null {
  const w = c.rest_state ? BY_SERVER[c.rest_state] : undefined;
  if (!w) return null;
  return w === 'Ready' && typeof c.urgency_rating === 'number' && c.urgency_rating >= DRINK_SOON_FROM ? 'Drink soon' : w;
}

export type Segment = { state: RestState; pct: number };

// The bar runs over days since roast: Resting to the window's start (rest_days_low), Ready, Drink soon (the last half of the urgency
// ramp, which urgency.ts runs from the window start over at most 130 days toward high + 7) up to the window's end (rest_days_high),
// then a Past best tail of 15% of that (at least a week). marker: today's place on it, capped at the end. Null without a roast
// date or BOTH rest values: with one end the server has no window either (no word), so there is nothing to draw.
export function freshness(c: { days_since_roast: number | null; rest_days_low: number | null; rest_days_high: number | null }): { segments: Segment[]; marker: number } | null {
  if (c.days_since_roast == null || c.rest_days_low == null || c.rest_days_high == null) return null;
  const a = c.rest_days_low;
  const b = Math.max(a, c.rest_days_high);
  const soon = Math.min(b, a + Math.min(b + 7 - a, 130) / 2);
  const end = b + Math.max(7, Math.round(b * 0.15));
  const cuts: [RestState, number, number][] = [['Resting', 0, a], ['Ready', a, soon], ['Drink soon', soon, b], ['Past best', b, end]];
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

// The line under the Freshness bar. drink_before is the window's end (high) plus a 7-day grace week, but the word turns Past best
// at the window's end: once it says Past best the note counts from the window's end (never "days left" beside Past best).
export function drinkNote(c: { drink_before: string | null }, today: string, word: RestState | null, fmt: (iso: string) => string): string | null {
  const by = c.drink_before;
  if (!by) return null;
  const days = (k: number) => `${k} ${k === 1 ? 'day' : 'days'}`;
  if (word === 'Past best') {
    const end = new Date(Date.parse(by) - 7 * 86_400_000).toISOString().slice(0, 10);
    return `${days(Math.max(1, -daysUntil(end, today)))} past best (rest ends ${fmt(end)})`;
  }
  const n = daysUntil(by, today);
  return `drink by ${fmt(by)} · ${n > 0 ? `${days(n)} left` : n === 0 ? 'last day' : `${days(-n)} past best`}`;
}
