import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import type { Section } from '#lib/paths.ts';

const ORDER: Section[] = ['coffees', 'stats', 'recaps', 'recipes', 'water', 'gear', 'pick'];

// 302, not 301: the target depends on the account's visibility settings. None visible: /coffees shows the 403 page.
export const load: PageServerLoad = ({ params, url, locals }) => {
  const first = ORDER.find((s) => locals.target?.visible.has(s)) ?? 'coffees';
  redirect(302, `/users/${params.username}/${first}${url.search}`);
};
