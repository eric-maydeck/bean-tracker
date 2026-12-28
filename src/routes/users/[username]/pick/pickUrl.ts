import { parseCard } from '#lib/gearUrl.ts';
import { R } from '#lib/paths.ts';
import { pickOne } from '#lib/pageUrlState.ts';
import { COFFEE_LINK, parseKind } from '#lib/pick/kindMemory.ts';
import { cleanName } from '#lib/pick/profiles.ts';
import { MAX_NAME } from '#lib/pick/custom.ts';
import { BREWER_DEFAULTS, parseBrewerRules, type BrewerRules } from '#lib/pick/brewers.ts';
import { DEFAULT_RULES, parseRules } from '#lib/pick/rules.ts';
import type { Game, Kind, PickRules, GameRules } from '#lib/pick/types.ts';

// /pick state: `pick` (the kind), `game` (wheel or d20; none = the visitor's last game today), the rules, the list choice, a held pick and a shared result.
export { parseKind };
export const parseGame = (p: URLSearchParams): Game | undefined => pickOne(p, 'game', ['wheel', 'd20']);

/** `coffees=custom`: play with the visitor's own list (kept in their browser, so never in a share link). Bare = the site's coffees. */
export const parseCoffees = (p: URLSearchParams): 'custom' | undefined => pickOne(p, 'coffees', ['custom']);

/** `brewers=custom`: the brewer side's `coffees=custom`. */
export const parseBrewers = (p: URLSearchParams): 'custom' | undefined => pickOne(p, 'brewers', ['custom']);

const dripperKey = (v: string | null): string | undefined => {
  const key = parseCard(v);
  return key?.startsWith('dripper-') ? key : undefined;
};
/** `b=<gear key>`: the site brewer a shared result was, as `c` is for a coffee. */
export const parseBrewerKey = (p: URLSearchParams): string | undefined => dripperKey(p.get('b'));

/** `roll=<n>`: the result a share link replays, 1-20 (a d20 face, or the wheel's slice number; whether it fits the board is checked where the board is known). */
export function parseRoll(p: URLSearchParams): number | undefined {
  const v = p.get('roll')?.trim();
  const n = v && /^\d+$/.test(v) ? Number(v) : 0;
  return n >= 1 && n <= 20 ? n : undefined;
}
const coffeeId = (raw: string | null): number | undefined => {
  const v = raw?.trim();
  const n = v && /^\d+$/.test(v) ? Number(v) : 0;
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
};
/** `c=<coffee id>`: the site coffee a shared result was (positive integer). Alone it replays on the wheel; the d20 needs `roll` too. */
export const parseCoffeeParam = (p: URLSearchParams): number | undefined => coffeeId(p.get('c'));
/** `name=<coffee name>`: a custom list's coffee that came up (with `coffees=custom`), trimmed and cut to the list's own name length. */
export const parseName = (p: URLSearchParams): string | undefined => p.get('name')?.trim().slice(0, MAX_NAME).trim() || undefined;
/** The pick held from the other side: `with=` (a gear key on the coffee side, a coffee id on the brewer side) or `withname=` (a custom entry); `with` wins. */
export function parseHeld(p: URLSearchParams, kind: Kind): { ref: string } | { name: string } | undefined {
  const ref = kind === 'brewer' ? coffeeId(p.get('with'))?.toString() : dripperKey(p.get('with'));
  if (ref) return { ref };
  const name = p.get('withname')?.trim().slice(0, MAX_NAME).trim();
  return name ? { name } : undefined;
}
/** `crit=success|fail`: the shared result was that crit (with `c`). */
export const parseCrit = (p: URLSearchParams): 'success' | 'fail' | undefined => pickOne(p, 'crit', ['success', 'fail']);

/** `profile`: a saved rules profile's name, trimmed; empty or over 60 characters is ignored. Matching against the owner's names is the server's. */
export const MAX_PROFILE_PARAM = 60;
export function parseProfile(p: URLSearchParams): string | undefined {
  const v = p.get('profile')?.trim();
  return v && v.length <= MAX_PROFILE_PARAM ? v : undefined;
}
/** `select`: a saved profile's name to load and show in the Rules panel on arrival (where a copy to my account lands), trimmed; empty or over 60 characters is ignored. Dropped from the URL once used. */
export const parseSelect = (p: URLSearchParams): string | undefined => {
  const v = p.get('select')?.trim();
  return v && v.length <= MAX_PROFILE_PARAM ? v : undefined;
};
/** `rules=default`: play the default rules (a share of no profile). A separate param so a profile named "default" cannot collide. */
export const parseDefaultRules = (p: URLSearchParams): boolean => p.get('rules')?.toLowerCase() === 'default';

/**
 * `rules=<code>`: the rules themselves in the link (a visitor's localStorage profile), base64url of `{n: name, r: the fields that differ from the defaults}`.
 * Untrusted input: the character set and length are checked here, the content in `decodeRulesLink`. "default" is never a code.
 */
export const MAX_RULES_CODE = 2000;
export function parseRulesCode(p: URLSearchParams): string | undefined {
  const v = p.get('rules')?.trim();
  return v && v.length <= MAX_RULES_CODE && v.toLowerCase() !== 'default' && /^[A-Za-z0-9_-]+$/.test(v) ? v : undefined;
}
/** The code for a link, or null when it would be longer than the decoder accepts (the share then falls back to the default rules). */
export function encodeRulesLink<R extends GameRules>(name: string, rules: R, kind: Kind = 'coffee'): string | null {
  const defaults = new Map<string, unknown>(Object.entries(kind === 'brewer' ? BREWER_DEFAULTS : DEFAULT_RULES));
  const diff = Object.fromEntries(Object.entries(rules).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(defaults.get(k))));
  let bin = '';
  new TextEncoder().encode(JSON.stringify({ n: name, r: diff })).forEach((b) => (bin += String.fromCharCode(b)));
  const code = btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  return code.length <= MAX_RULES_CODE ? code : null;
}
/** The profile name and the validated rules (per-field fallback to the defaults) a code carries, or null when it cannot be read. */
export function decodeRulesLink(code: string, kind?: 'coffee'): { name: string; rules: PickRules } | null;
export function decodeRulesLink(code: string, kind: 'brewer'): { name: string; rules: BrewerRules } | null;
export function decodeRulesLink(code: string, kind: Kind): { name: string; rules: PickRules | BrewerRules } | null;
export function decodeRulesLink(code: string, kind: Kind = 'coffee'): { name: string; rules: PickRules | BrewerRules } | null {
  try {
    if (code.length > MAX_RULES_CODE || !/^[A-Za-z0-9_-]+$/.test(code)) return null;
    const bytes = Uint8Array.from(atob(code.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
    const o: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
    const { n, r } = o as { n?: unknown; r?: unknown };
    const name = typeof n === 'string' ? cleanName(n) : null;
    if (!name || !r || typeof r !== 'object' || Array.isArray(r)) return null;
    return { name, rules: kind === 'brewer' ? parseBrewerRules(r) : parseRules(r) };
  } catch {
    return null;
  }
}

export function pickParams(s: { kind?: Kind; game?: Game; coffees?: 'custom'; brewers?: 'custom'; profile?: string; select?: string; rulesCode?: string; defaultRules?: boolean; roll?: number; c?: number; b?: string; name?: string; crit?: 'success' | 'fail'; with?: string; withname?: string }): URLSearchParams {
  const p = new URLSearchParams();
  // Coffee is unwritten, except with a held pick: a refresh must not follow the remembered side.
  if (s.kind === 'brewer') p.set('pick', 'brewer');
  else if (s.with || s.withname) p.set('pick', 'coffee');
  if (s.game) p.set('game', s.game);
  if (s.coffees) p.set('coffees', s.coffees);
  if (s.brewers) p.set('brewers', s.brewers);
  if (s.select) p.set('select', s.select);
  if (s.profile) p.set('profile', s.profile);
  else if (s.rulesCode) p.set('rules', s.rulesCode);
  else if (s.defaultRules) p.set('rules', 'default'); // a profile wins, then a code
  if (s.roll) p.set('roll', String(s.roll)); // a shared result: the face or slice number,
  const named = (s.coffees === 'custom' || s.brewers === 'custom') && s.name;
  if (named) p.set('name', named); // a custom list's entry (its ids are its own, so by name)
  if (s.c) p.set('c', String(s.c));
  if (s.b) p.set('b', s.b);
  if ((s.c || s.b || named) && s.crit) p.set('crit', s.crit); // the crit it was
  if (s.with) p.set('with', s.with);
  else if (s.withname) p.set('withname', s.withname);
  return p;
}

export const pickHref = (p?: URLSearchParams): string => (p?.size ? `${R.pick}?${p}` : R.pick);

/** A share link never reads the kind memory: a coffee one with nothing that says coffee gets `pick=coffee`. */
export function shareHref(p: URLSearchParams): string {
  if (!p.has('pick') && !COFFEE_LINK.some((k) => p.has(k))) p.set('pick', 'coffee');
  return pickHref(p);
}
