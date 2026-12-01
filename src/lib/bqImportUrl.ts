import { R } from '#lib/paths.ts';
import type { ReadParams } from './pageUrlState';
// /coffees/<slug>?bq=import opens the page with its Bean Conqueror import panel showing.
export const bqImportHref = (slug: string) => `${R.coffees}/${slug}?bq=import`;
export const bqImportRequested = (p: ReadParams) => p.get('bq') === 'import';

// /coffees/<slug>?edit=1 opens the page already in its top Edit mode (On Deck's tile menu); the page strips it once used.
export const editHref = (slug: string) => `${R.coffees}/${slug}?edit=1`;
export const editRequested = (p: ReadParams) => p.get('edit') === '1';

// /coffees/<slug>?clone=1 opens the page with the Clone form up (the On Deck tile's Clone icon); dropped once used.
export const cloneHref = (slug: string) => `${R.coffees}/${slug}?clone=1`;
export const cloneRequested = (p: ReadParams) => p.get('clone') === '1';
