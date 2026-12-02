import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { discordConfigured, discordErrorFor } from '#lib/server/discord.ts';
import { getSharedDb, signupMode } from '#lib/server/sharedDb.ts';
import type { Account } from '#lib/server/accounts.ts';
import { attemptLogin, resolveClientIp } from '#lib/server/loginRateLimit.ts';
import { endSession, passwordSignIn } from '#lib/server/sessions.ts';
import { completeSignIn } from '#lib/server/signIn.ts';
import { homeOf } from '#lib/server/accountRoute.ts';

export const load: PageServerLoad = ({ url }) => ({
  discordEnabled: discordConfigured(),
  signupMode: signupMode(getSharedDb()),
  passwordOpen: url.searchParams.get('method') === 'password',
  discordError: discordErrorFor(url.searchParams.get('discord'))
});

export const actions: Actions = {
  login: async (event) => {
    const formData = await event.request.formData();
    const username = String(formData.get('username') ?? '');
    const password = String(formData.get('password') ?? '');
    const found: { account?: Account } = {};
    const result = await attemptLogin(resolveClientIp(event.request, event.getClientAddress), async () => {
      const a = await passwordSignIn(username, password);
      if (a) found.account = a;
      return !!a;
    });
    if (!result.ok) {
      return result.reason === 'locked'
        ? fail(429, { error: 'Too many attempts. Try again later.' })
        : fail(400, { error: 'Incorrect username or password' });
    }
    completeSignIn(event, found.account!, 'password', {
      remember: formData.get('remember') != null,
      redirectTo: String(formData.get('redirectTo') ?? '')
    });
  },
  logout: async (event) => {
    const home = homeOf(event.locals);
    endSession(event);
    redirect(303, `${home}/coffees`);
  }
};
