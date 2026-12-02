import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getSharedDb, signupMode } from '#lib/server/sharedDb.ts';
import { discordConfigured, discordErrorFor } from '#lib/server/discord.ts';

// Signed in: your own coffees (old links with a query keep it). Signed out: the home page.
export const load: PageServerLoad = ({ url, locals }) => {
  if (locals.account) redirect(303, `/users/${locals.account.username}/coffees${url.search}`);
  return {
    discordEnabled: discordConfigured(),
    signupMode: signupMode(getSharedDb()),
    discordError: discordErrorFor(url.searchParams.get('discord'))
  };
};
