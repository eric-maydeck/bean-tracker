import type { RequestHandler } from './$types';
import { requireOwner } from '#lib/server/auth.ts';
import { toOrigin } from '#lib/server/roasterWebsites.ts';
import { suggest } from '#lib/server/imageSuggest/index.ts';
import { GEAR_KINDS, type GearKind } from '#lib/gear.ts';
import { BREWER_TYPES, BREWER_LABEL, brewerKindLabel } from '#lib/insightsUrl.ts';

const TERM: Record<GearKind, string> = { dripper: 'dripper', grinder: 'coffee grinder', filter: 'coffee filter', accessory: 'coffee accessory',
  basket: 'espresso basket', portafilter: 'portafilter', tamper: 'espresso tamper', puckscreen: 'puck screen', burrs: 'coffee grinder burrs' };
const BREWER_TERM: Record<string, string> = { Dripper: 'dripper', Machine: 'espresso machine', Brewer: 'coffee brewer' };

// The search word: a brewer takes the word for its brew type (key or label, e.g. 'espresso' / 'Espresso'); blank = Dripper.
export function _term(kind: GearKind, brewType?: unknown): string {
  if (kind !== 'dripper') return TERM[kind];
  const t = BREWER_TYPES.find((x) => x === brewType || BREWER_LABEL[x] === brewType);
  return BREWER_TERM[t ? brewerKindLabel(t) : 'Dripper'];
}

// The gear form's Suggest: the coffee one's search, worded for gear. POST, so SvelteKit's CSRF check covers it.
export const POST: RequestHandler = async ({ request, locals }) => {
  requireOwner(locals);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const kind = body?.kind as GearKind;
  if (!GEAR_KINDS.includes(kind)) return Response.json({ error: 'Unknown kind of gear' }, { status: 400 });
  const name = str(body?.model) ?? str(body?.name);
  if (!name) return Response.json({ error: 'A name is required' }, { status: 400 });
  const typedSite = str(body?.site);
  const site = typedSite ? toOrigin(typedSite) : null;
  if (typedSite && !site) return Response.json({ error: "That site isn't a web address" }, { status: 400 });
  const result = await suggest({ roaster: str(body?.brand) ?? '', name, origin: null, roastDate: null, site, term: _term(kind, body?.brewType) });
  return Response.json({ ...result, storedSite: null });
};
