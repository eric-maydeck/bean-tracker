import type { LayoutServerLoad } from './$types';
import { navOrder } from '#lib/help.ts';
import { guides } from './guides.ts';

export const load: LayoutServerLoad = () => ({ nav: navOrder(guides).map((g) => ({ slug: g.slug, title: g.title })) });
