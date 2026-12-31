import { R } from '#lib/paths.ts';
import { GEAR_KINDS, GEAR_SECTIONS, type GearKind, type GearSection } from '#lib/gear.ts';
import type { BrewerType } from '#lib/insightsUrl.ts';

// /gear view state: the sections whose retired shelf is open, the open trophy card. Explicit choices only.
export interface GearUrlState { retired?: GearSection[]; card?: string }

// The old kind keys (before sections) still open their shelves; a dripper kind now spans three sections.
const LEGACY: Record<string, GearSection[]> = { dripper: ['drippers', 'machines', 'brewers'], filter: ['filters'], grinder: ['grinders'], accessory: ['accessories'] };

// A comma list of section slugs (or old kind keys), in GEAR_SECTIONS order; junk is dropped and nothing valid is undefined. "open" is every section.
function sectionList(v: string | null): GearSection[] | undefined {
  const given = (v ?? '').toLowerCase().split(',').map((x) => x.trim());
  const set = new Set<string>(given.flatMap((x) => LEGACY[x] ?? [x]));
  const picked = set.has('open') ? [...GEAR_SECTIONS] : GEAR_SECTIONS.filter((k) => set.has(k));
  return picked.length ? picked : undefined;
}

// The open trophy card on Gear: one "kind-slug" key, lowercased; anything else is dropped.
const CARD = new RegExp(`^(${GEAR_KINDS.join('|')})-[a-z0-9]+(-[a-z0-9]+)*$`);
export function parseCard(v: string | null): string | undefined {
  const x = (v ?? '').trim().toLowerCase();
  return CARD.test(x) ? x : undefined;
}

export function parseGear(p: URLSearchParams): GearUrlState {
  return { retired: sectionList(p.get('retired')), card: parseCard(p.get('card')) };
}

export function serializeGear(s: GearUrlState): URLSearchParams {
  const p = new URLSearchParams();
  if (s.retired?.length) p.set('retired', s.retired.join(','));
  if (s.card) p.set('card', s.card);
  return p;
}

// The old /stats?tab=gear address: its retired/card params (and the retired `gear` kind filter, dropped) move to /gear; null when it carries none.
export function gearRedirect(url: URL): string | null {
  const p = url.searchParams;
  if (p.get('tab') !== 'gear' || !['gear', 'retired', 'card'].some((k) => p.has(k))) return null;
  const q = serializeGear(parseGear(p)).toString();
  return q ? `${R.gear}?${q}` : R.gear;
}

// A gear card's link to its stats: the Overview filtered to it (brewer and filter by name; grinder, burr set, machine, soup brewer and basket by
// the lab's slug, `slug`; a grinder falls back to its key minus "grinder-"). `brewType` tells a machine and a soup brewer from a dripper.
export function statsLink(t: { kind: GearKind; key: string; name: string; brewType?: BrewerType | null }, slug?: string): string {
  const param = t.kind === 'dripper' ? (t.brewType === 'espresso' || t.brewType === 'batch' ? 'machine' : t.brewType === 'soup' ? 'soupbrewer' : 'brewer') : t.kind;
  const value = param === 'brewer' || param === 'filter' ? t.name : (slug ?? t.key.replace(/^grinder-/, ''));
  return `${R.stats}?${new URLSearchParams({ [param]: value })}`;
}
