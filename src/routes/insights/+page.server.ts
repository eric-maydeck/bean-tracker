import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { ownerUsername } from '#lib/server/accounts.ts';

// Insights became /users/<owner>/stats; keep old links (and their query) working. The hash is the browser's.
export const load: PageServerLoad = ({ url }) => {
  redirect(301, `/users/${ownerUsername(getSharedDb())}/stats${url.search}`);
};
