import type { PageServerLoad } from './$types';
import { neighbours, renderGuide } from '#lib/help.ts';
import { guides } from '#lib/server/guides.ts';

export const load: PageServerLoad = () => ({ html: renderGuide(guides.find((g) => g.slug === 'index')?.body ?? ''), pager: neighbours(guides, 'index') });
