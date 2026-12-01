import type { PageServerLoad } from './$types';
import { findLiveLink } from '#lib/server/links.ts';
import { COOKIE_OPTS, discordConfigured } from '#lib/server/discord.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';

export const load: PageServerLoad = ({ params, cookies }) => {
  cookies.delete('bt_signup', COOKIE_OPTS); // a fresh invite visit drops any stale Discord signup handoff
  return {
  live: !!findLiveLink(getSharedDb(), params.token, 'invite'),
  discord: discordConfigured()
  };
};
