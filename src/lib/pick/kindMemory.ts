import { pickOne } from '#lib/pageUrlState.ts';
import { loadChoice } from '#lib/rememberedChoice.ts';
import type { Kind } from './types';

/** An hour since last use. The stored value is `serializeChoice(kind, now)`. */
export const KIND_TTL_MS = 3_600_000;

/** `pick=coffee|brewer`: what is being picked. Bare = coffee, or the remembered side. */
export const parseKind = (p: URLSearchParams): Kind | undefined => pickOne(p, 'pick', ['coffee', 'brewer']);

// Params of coffee links made before brewers: they never read the memory.
export const COFFEE_LINK = ['c', 'roll', 'profile', 'rules', 'coffees', 'select'];

/** Which side Pick for me opens on: `pick=`, else coffee for a link, else the remembered kind while fresh. */
export function resolveKind(p: URLSearchParams, stored: string | null, now: number): Kind {
  const asked = parseKind(p);
  if (asked) return asked;
  if (COFFEE_LINK.some((k) => p.has(k))) return 'coffee';
  const kind = loadChoice<Kind>(stored, ['coffee', 'brewer'], now, KIND_TTL_MS);
  // loadChoice has parsed it already; a stamp from the future would never expire
  return kind && JSON.parse(stored!).lastUsed <= now ? kind : 'coffee';
}
