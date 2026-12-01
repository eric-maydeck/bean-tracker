import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { ownerUsername } from '#lib/server/accounts.ts';

// The coffee list lives at /users/<owner>/coffees (shareable); keep old links working.
export const load: PageServerLoad = ({ url }) => {
  redirect(301, `/users/${ownerUsername(getSharedDb())}/coffees${url.search}`);
};
