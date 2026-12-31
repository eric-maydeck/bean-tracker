import { withComputedFields } from '#lib/server/urgency.ts';
import type { CoffeeRow } from '#lib/types.ts';
import { coffeeImage } from '#lib/coffeeImage.ts';
import type { PickCoffee } from '#lib/pick/types.ts';

// Pick's pool input: every non-archived coffee. Frozen (started, not ended) overrides open/backlog.
export function buildPickCoffees(rows: CoffeeRow[], today: Date, degrees: Map<string, number> = new Map()): PickCoffee[] {
  return rows.map((row) => {
    const c = withComputedFields(row, today);
    return {
      id: c.id,
      slug: c.slug,
      name: c.coffee_name,
      roaster: c.roaster,
      sub: c.roaster,
      image: coffeeImage(c, c.coffee_name)?.src ?? null,
      fill: coffeeImage(c, c.coffee_name)?.fill ?? null,
      category: c.frozen_start_date && !c.frozen_end_date ? 'frozen' : c.status === 'open' ? 'open' : 'backlog',
      decaf: c.decaf === 1,
      urgency: typeof c.urgency_rating === 'number' ? c.urgency_rating : null,
      origin: c.origin ?? null,
      roastLevel: c.roast_level ?? null,
      processing: c.processing ?? null,
      info: {
        degrees: (c.roast_level && degrees.get(c.roast_level)) || 0,
        costPerGram: c.cost_per_gram, amountG: c.amount_g, gramsLeft: c.grams_left ?? null,
        roastDate: c.roast_date, daysSinceRoast: c.days_since_roast, drinkAfter: c.drink_after, drinkBefore: c.drink_before,
        status: c.status,
        producer: c.producer || null, farm: c.farm || null, variety: c.variety || null, region: c.region || null,
        elevation: c.elevation || null, harvestTime: c.harvest_time || null, certification: c.certification || null, tastingNotes: c.tasting_notes || null
      }
    };
  });
}
