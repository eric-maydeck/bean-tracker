import type { RequestHandler } from './$types';
import { requireOwner } from '#lib/server/auth.ts';
import { toOrigin } from '#lib/server/roasterWebsites.ts';
import { suggest } from '#lib/server/imageSuggest/index.ts';
import { GEAR_KINDS, type GearKind } from '#lib/gear.ts';

const TERM: Record<GearKind, string> = { dripper: 'dripper', grinder: 'coffee grinder', filter: 'coffee filter', accessory: 'coffee accessory',
  basket: 'espresso basket', portafilter: 'espresso portafilter', tamper: 'espresso tamper', puckscreen: 'espresso puck screen', puckpaper: 'espresso puck paper' };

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
  const result = await suggest({ roaster: str(body?.brand) ?? '', name, origin: null, roastDate: null, site, term: TERM[kind] });
  return Response.json({ ...result, storedSite: null });
};
