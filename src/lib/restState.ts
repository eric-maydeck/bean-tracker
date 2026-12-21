// The coffee page's Rested tile word, from the coffee's own Drink after / Drink before dates (ISO strings compare as text).
export type RestState = 'Resting' | 'Ready' | 'Past best';

export function restState(
  c: { days_since_roast: number | null; drink_after: string | null; drink_before: string | null },
  today: string
): RestState | null {
  if (c.days_since_roast == null || (!c.drink_after && !c.drink_before)) return null;
  if (c.drink_after && today < c.drink_after) return 'Resting';
  if (c.drink_before && today > c.drink_before) return 'Past best';
  return 'Ready';
}
