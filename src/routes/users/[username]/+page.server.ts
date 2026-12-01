import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

// 301 is fine here: the bare account url has no page of its own yet.
export const load: PageServerLoad = ({ params, url }) => {
  redirect(301, `/users/${params.username}/coffees${url.search}`);
};
