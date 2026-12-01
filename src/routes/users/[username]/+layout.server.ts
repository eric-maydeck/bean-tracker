import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals, params }) => (params.username, { canEdit: locals.canEdit, canSeePrivate: locals.canSeePrivate });
