import { error } from '@sveltejs/kit';
import type { LayoutServerLoad } from './$types';
import { ratingScales } from '#lib/server/coffeeRating.ts';
import { getDb } from '#lib/server/db.ts';
import { VIEW_AS_REFUSAL } from '#lib/server/viewAsLimits.ts';

export const load: LayoutServerLoad = ({ locals, params }) => {
  params.username; // reads the url account, so loads rerun when it changes
  if (locals.noAccount) error(404, locals.noAccount);
  if (locals.viewAsBlocked) error(403, VIEW_AS_REFUSAL);
  if (locals.sectionBlocked) error(403, 'This section is private');
  // Visitors get this too: scales only, never the settings or a rating.
  const ratingShown = ratingScales(getDb()).shown;
  return { canEdit: locals.canEdit, canSeePrivate: locals.canSeePrivate, visible: [...locals.target!.visible], ratingShown };
};
