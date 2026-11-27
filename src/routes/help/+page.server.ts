import type { PageServerLoad } from './$types';
import { renderGuide } from '#lib/help.ts';
import { guides } from './guides.ts';

export const load: PageServerLoad = () => ({ html: renderGuide(guides.find((g) => g.slug === 'index')?.body ?? '') });
