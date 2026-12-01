import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals }) => ({ canEdit: locals.canEdit, canSeePrivate: locals.canSeePrivate });
