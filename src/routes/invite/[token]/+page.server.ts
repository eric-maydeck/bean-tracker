import type { PageServerLoad } from './$types';
import { findLiveLink } from '#lib/server/links.ts';
import { discordConfigured } from '#lib/server/discord.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';

export const load: PageServerLoad = ({ params }) => ({
  live: !!findLiveLink(getSharedDb(), params.token, 'invite'),
  discord: discordConfigured()
});
