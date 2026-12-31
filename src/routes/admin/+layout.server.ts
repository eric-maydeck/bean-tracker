import { requireAdmin } from '#lib/server/auth.ts';
import type { LayoutServerLoad } from './$types';

// 404 for everyone but owner and admins. Form actions skip layout loads, so every action calls requireAdmin too.
export const load: LayoutServerLoad = ({ locals }) => {
  requireAdmin(locals);
};
