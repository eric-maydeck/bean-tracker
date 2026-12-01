import type { PageServerLoad } from './$types';
import { neighbours, renderGuide } from '#lib/help.ts';
import { homeOf } from '#lib/server/accountRoute.ts';
import { guides } from '#lib/server/guides.ts';

export const load: PageServerLoad = ({ locals }) => ({ html: renderGuide(guides.find((g) => g.slug === 'index')?.body ?? '', homeOf(locals)), pager: neighbours(guides, 'index') });
