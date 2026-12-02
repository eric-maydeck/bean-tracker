import { error } from '@sveltejs/kit';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals, params }) => {
  params.username; // reads the url account, so loads rerun when it changes
  if (locals.noAccount) error(404, locals.noAccount);
  if (locals.sectionBlocked) error(403, 'This section is private');
  return { canEdit: locals.canEdit, canSeePrivate: locals.canSeePrivate, visible: [...locals.target!.visible] };
};
