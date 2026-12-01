import type { PageServerLoad } from './$types';
import { findLiveLink } from '#lib/server/links.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';

export const load: PageServerLoad = ({ params }) => ({
  live: !!findLiveLink(getSharedDb(), params.token, 'invite'),
  discord: Boolean(process.env.DISCORD_CLIENT_ID)
});
