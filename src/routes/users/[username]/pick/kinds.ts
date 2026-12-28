import { brewerDefaults, customBrewerRules, customBrewers, parseBrewerRules, resolveBrewers, type BrewerRules, type PickBrewer } from '#lib/pick/brewers.ts';
import { customCoffees, customDefaults, customRules } from '#lib/pick/custom.ts';
import { resolveCrits } from '#lib/pick/pool.ts';
import { DEFAULT_RULES, parseRules } from '#lib/pick/rules.ts';
import type { GameRules, Kind, PickCoffee, PickItem, PickRules } from '#lib/pick/types.ts';
import { R } from '#lib/paths.ts';

/** What differs between picking a coffee and picking a brewer: the words, the rules, the pool and where an item lives. */
export interface KindDef<T extends PickItem = PickItem, Rules extends GameRules = GameRules> {
  kind: Kind; one: string; many: string; subLabel: string;
  /** `n`: how many items there are to play with. */
  // Method syntax, so either kind's definition reads as a plain `KindDef`.
  defaults(n: number): Rules; customDefaults(n: number): Rules; parse(raw: unknown): Rules;
  resolve(items: T[], rules: Rules, out: Set<number>): { pool: T[]; sittingOut: T[]; success: T[]; fail: T[] };
  customItems(names: string[]): T[];
  customRules(r: Rules): Rules; // what a typed list cannot play by
  href(item: T): string; // account-relative
}

export const KINDS: { coffee: KindDef<PickCoffee, PickRules>; brewer: KindDef<PickBrewer, BrewerRules> } = {
  coffee: {
    kind: 'coffee', one: 'coffee', many: 'coffees', subLabel: 'Roaster',
    defaults: () => DEFAULT_RULES, customDefaults, parse: parseRules, resolve: resolveCrits, customItems: customCoffees, customRules,
    href: (c) => `${R.coffees}/${c.slug}`
  },
  brewer: {
    kind: 'brewer', one: 'brewer', many: 'brewers', subLabel: 'Brand',
    defaults: brewerDefaults, customDefaults: brewerDefaults, parse: parseBrewerRules, resolve: resolveBrewers, customItems: customBrewers, customRules: customBrewerRules,
    href: (b) => `${R.gear}?card=${b.key}`
  }
};
