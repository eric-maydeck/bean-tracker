import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { neighbours, pageFor, renderGuide } from '#lib/help.ts';
import { homeOf } from '#lib/server/accountRoute.ts';
import { guides } from '#lib/server/guides.ts';

export const load: PageServerLoad = ({ params, locals }) => {
  const g = pageFor(guides, params.page);
  if (!g) error(404, 'Not found');
  return { html: renderGuide(g.body, homeOf(locals), g.toc), pager: neighbours(guides, g.slug) };
};
