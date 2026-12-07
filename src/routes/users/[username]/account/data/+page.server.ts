import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { verifyPassword } from '#lib/server/auth.ts';
import { attemptLogin, resolveClientIp } from '#lib/server/loginRateLimit.ts';
import { endSession, isRecentSignIn } from '#lib/server/sessions.ts';
import { deleteAccount, purgeAccount } from '#lib/server/accountLifecycle.ts';
import { me, requireAccountPage, REAUTH_MESSAGE } from '#lib/server/accountPage.ts';

export const load: PageServerLoad = ({ locals, url, params }) => {
  params.username; // rerun when the account in the url changes
  const account = requireAccountPage(locals, url);
  return { hasPassword: !!me(locals).passwordHash, username: account.username, isOwner: account.role === 'owner' };
};

export const actions: Actions = {
  // `mode` = delete (restorable for 90 days on request) or now (purged at once). Needs the password, or a recent sign-in without one.
  delete: async (event) => {
    const { request, locals, getClientAddress } = event;
    const bad = (del: string) => fail(400, { del });
    const a = me(locals);
    if (a.role === 'owner') return bad("The owner account can't be deleted here"); // nobody can restore an owner
    const f = await request.formData();
    const mode = String(f.get('mode') ?? '');
    if (mode !== 'delete' && mode !== 'now') return bad('Choose how to delete your account');
    if (a.passwordHash) {
      const r = await attemptLogin('password', resolveClientIp(request, getClientAddress), a.username, () => verifyPassword(String(f.get('current') ?? ''), a.passwordHash!));
      if (!r.ok) return r.reason === 'locked' ? fail(429, { del: 'Too many attempts. Try again later.' }) : bad('Password is wrong');
    } else if (!isRecentSignIn(getSharedDb(), locals.sessionId)) return bad(REAUTH_MESSAGE);
    const db = getSharedDb();
    deleteAccount(db, 'self', a);
    if (mode === 'now') purgeAccount(db, 'self', a);
    endSession(event);
    redirect(303, '/');
  }
};
