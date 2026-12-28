import type { RequestHandler } from './$types';
import { curationDb, getDb } from '#lib/server/db.ts';
import { requireOwner } from '#lib/server/auth.ts';
import { GEAR_KINDS, TOOL_KINDS, isWebUrl, parseGearValues, type GearKind } from '#lib/gear.ts';
import { saveGearDetails, setOwned, setToolKind } from '#lib/server/gearDetails.ts';
import { brewTypeOfLabel, loadBrewTypeOverrides, setBrewerType } from '#lib/server/brewGear.ts';
import { queueReadings } from '#lib/server/pourReadings.ts';
import { queueFillMissing } from '#lib/server/imageFills.ts';
import { applyBurrEdit, parseBurrEdit, removeBurrSet, setKindKeepingCards } from '#lib/server/burrs.ts';
import { localToday } from '#lib/server/insights/time.ts';

const bad = (error: string) => Response.json({ error }, { status: 400 });

// Admin save of a piece of gear's stored details and photo URL. The photo's copy and
// backdrop are made in the background, never awaited.
export const POST: RequestHandler = async ({ request, locals }) => {
  requireOwner(locals);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const kind = GEAR_KINDS.find((k) => k === body?.kind) as GearKind | undefined;
  if (!body || !kind) return bad('Unknown kind');
  // Not trimmed: grinder names are matched raw against Bean Conqueror's.
  const name = typeof body?.name === 'string' ? body.name : '';
  if (!name.trim()) return bad('Name is required');
  if (name.length > 200) return bad('Name is too long (200 characters at most)');
  const parsed = parseGearValues(kind, body?.values);
  if ('error' in parsed) return bad(parsed.error);
  const url = typeof body?.image_url === 'string' ? body.image_url.trim() : body?.image_url == null ? '' : null;
  if (url !== '' && !(url !== null && isWebUrl(url))) return bad("That image isn't a web address");
  const toolKind = body?.toolKind === undefined ? undefined : TOOL_KINDS.find((k) => k === body.toolKind);
  if (body?.toolKind !== undefined && !toolKind) return bad('Unknown tool kind');
  const owned = body?.owned;
  if (owned !== undefined && typeof owned !== 'boolean') return bad('Owned must be true or false');
  const db = getDb();
  const cur = curationDb(); // the owner edits the shared default, others their own override
  const edit = parseBurrEdit(db, kind, name, body, localToday());
  if ('error' in edit) return bad(edit.error);
  // A burr set card always stores its kind (first: with no card of its own, one kept under Filter or another kind moves).
  if (kind === 'burrs' && (!toolKind || toolKind === kind)) setKindKeepingCards(db, cur, name, kind);
  // Brew type is per person: it goes to this account's own db, never into the (possibly shared) card.
  const { brewType, ...values } = parsed.values;
  saveGearDetails(cur, { kind, name, values, imageUrl: url || null });
  if (kind === 'dripper') {
    const before = loadBrewTypeOverrides(db).get(name);
    setBrewerType(db, name, brewTypeOfLabel(brewType));
    if (loadBrewTypeOverrides(db).get(name) !== before) void queueReadings(db); // re-reads brews whose type changed
  }
  if (owned !== undefined) setOwned(db, kind, name, owned); // per account
  if (toolKind && toolKind !== kind && (TOOL_KINDS as readonly string[]).includes(kind)) {
    if (kind === 'burrs' || toolKind === 'burrs') setKindKeepingCards(db, cur, name, toolKind);
    else setToolKind(db, name, toolKind, new Date(), cur);
  }
  // A set switched to another kind comes off its grinders.
  const restore = applyBurrEdit(db, cur, name, edit, kind === 'burrs' && toolKind && toolKind !== kind ? name : null);
  void queueFillMissing(db);
  return Response.json({ ok: true, restore });
};

// Removes a burr set added by hand. POSTing its card again with the returned `restore` undoes it.
export const DELETE: RequestHandler = async ({ request, locals }) => {
  requireOwner(locals);
  const body = (await request.json().catch(() => null)) as { kind?: unknown; name?: unknown } | null;
  if (body?.kind !== 'burrs') return bad('Unknown kind');
  if (typeof body.name !== 'string' || !body.name.trim()) return bad('Name is required');
  const restore = removeBurrSet(getDb(), curationDb(), body.name);
  return restore ? Response.json({ ok: true, restore }) : bad(`"${body.name}" can't be removed`);
};
