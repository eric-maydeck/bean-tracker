import type { DatabaseSync } from 'node:sqlite';
import { fieldsFor, sectionOf, specText } from '#lib/gear.ts';
import { BREWER_LABEL } from '#lib/insightsUrl.ts';
import type { BrewerSection, PickBrewer } from '#lib/pick/brewers.ts';
import { customId } from '#lib/pick/custom.ts';
import { hiddenCosts } from './costHiding.ts';
import { getGearDetails } from './gearDetails.ts';
import { dialInIds, onceDialed } from './insights/dialed.ts';
import { loadFacts } from './insights/facts.ts';
import { localToday } from './insights/time.ts';
import { gearArchive, trophyCase, type Trophy } from './insights/trophies.ts';

/**
 * Pick for me's brewers: the gear page's dripper cards, with its arguments. Fields are copied one by one, so a card's cost
 * never comes along. The gear page's 90-day "retired" is ignored: only BQ's archive flag counts.
 * A brewer no longer owned is left out altogether.
 */
export const pickBrewers = (db: DatabaseSync): PickBrewer[] => drippers(db).filter((t) => t.owned).map(toBrewer);

/** The one brewer a shared link names that is no longer owned, to show it and nothing more; never part of `pickBrewers`. */
export function goneBrewer(db: DatabaseSync, key: string): PickBrewer | null {
  const t = drippers(db).find((c) => c.key === key && !c.owned);
  return t ? { ...toBrewer(t), gone: true } : null;
}

function drippers(db: DatabaseSync): Trophy[] {
  const brews = loadFacts(db, hiddenCosts(db).stats).brews;
  const cards = trophyCase(brews, gearArchive(db), localToday(), { ratings: 'current', scored: onceDialed(brews, dialInIds(brews)) }, getGearDetails(db));
  return cards.filter((t) => t.kind === 'dripper');
}

function toBrewer(t: Trophy): PickBrewer {
  const type = t.brewType!; // every dripper card has one
  const typeLabel = BREWER_LABEL[type];
  const fields = fieldsFor('dripper', { brewType: type }); // only the fields its brew type shows, as on its card
  const spec = (key: string) => {
    const f = fields.find((x) => x.key === key);
    return f && t.values[key] !== undefined ? specText(f, t.values[key]) : null;
  };
  const brand = spec('brand');
  const groups: PickBrewer['groups'] = { brewType: typeLabel };
  for (const key of ['shape', 'material', 'flow', 'machineStyle'] as const) {
    const v = spec(key);
    if (v) groups[key] = v;
  }
  return {
    id: customId(t.name), name: t.name, key: t.key, sub: brand ?? '', brand, image: t.image?.src ?? null, fill: t.image?.fill ?? null,
    section: sectionOf('dripper', type) as BrewerSection, typeLabel, archived: t.archived, groups, brews: t.brews, lastUsed: t.lastUsed!, // a dripper card always has brews
    info: {
      size: spec('size'), heating: spec('heating'), groupSize: spec('groupSize'), rating: t.rating,
      favorite: t.favorite && { label: t.favoriteKind === 'basket' ? 'Favorite basket' : 'Favorite filter', name: t.favorite.name }
    }
  };
}
