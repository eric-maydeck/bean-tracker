import { R } from '#lib/paths.ts';
import type { Held, PickResult } from './types';

/** Coffee and brewer as one brew (#307). A custom entry has no ref, so it goes by name. */
export const samePair = (a: Held | undefined, b: Held | undefined): boolean => !!a && !!b && a.ref === b.ref && (a.ref !== undefined || a.name === b.name);

/** The pair to show: only when the result landed with this held pick. */
export const pairFor = (result: PickResult | null, held: Held | undefined): Held | undefined => (samePair(result?.pair, held) ? held : undefined);

/** Brew now for a coffee, with the brewer filled in when the account has it. */
export const brewHref = (coffeeSlug: string, brewerName?: string): string =>
  `${R.coffees}/${coffeeSlug}/brew${brewerName ? `?${new URLSearchParams({ dripper: brewerName })}` : ''}`;
