import { fail, redirect } from '@sveltejs/kit';
import type { Actions } from './$types';
import { safeRedirectTarget } from '#lib/server/auth.ts';
import type { Account } from '#lib/server/accounts.ts';
import { attemptLogin, resolveClientIp } from '#lib/server/loginRateLimit.ts';
import { endSession, passwordSignIn, startSession } from '#lib/server/sessions.ts';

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
    startSession(event, found.account!.id, 'password', formData.get('remember') != null);
    redirect(303, safeRedirectTarget(String(formData.get('redirectTo') ?? '')));
  },
  logout: async (event) => {
    endSession(event);
    redirect(303, '/coffees');
  }
};
