import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { SESSION_COOKIE_NAME, hashPassword, verifyPassword } from '#lib/server/auth.ts';
import { attemptLogin, resolveClientIp } from '#lib/server/loginRateLimit.ts';
import { canTurnOffTotp, clearTrustedDevices, disableTotp, verifyCode } from '#lib/server/mfa.ts';
import { discordConfigured } from '#lib/server/discord.ts';
import { cookieOpts, endSession, isRecentSignIn, listSessions, signOutEverywhere, signOutSession } from '#lib/server/sessions.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { getAccount, updateAccount } from '#lib/server/accounts.ts';
import { me, requireAccountPage } from '#lib/server/accountPage.ts';

export const load: PageServerLoad = ({ locals, url, params }) => {
  params.username; // rerun when the account in the url changes
  const account = requireAccountPage(locals, url);
  const shared = getSharedDb();
  const a = getAccount(shared, account.id);
  if (!a) return { security: null };
  const d = url.searchParams.get('discord');
  return {
    security: {
      username: a.username, role: a.role, hasPassword: !!a.passwordHash, discordLinked: !!a.discordId, discordConfigured: discordConfigured(),
      discord: d === 'linked' || d === 'taken' || d === 'failed' || d === 'reauth' ? (d as 'linked' | 'taken' | 'failed' | 'reauth') : null,
      totpOn: !!a.totpSecret, canTurnOffTotp: canTurnOffTotp(a),
      devices: listSessions(shared, a.id).map((s) => ({
        id: s.id, device: s.device, method: s.method, ip: s.ip, location: s.location,
        lastSeenAt: new Date(s.lastSeenAt).toISOString(), current: s.id === locals.sessionId
      }))
    }
  };
};

const bad = (sec: string) => fail(400, { sec });
const MIN_PASSWORD = 12;
const REAUTH_MESSAGE = 'For your security, sign in again to do this.';

export const actions: Actions = {
  setPassword: async ({ request, locals, getClientAddress }) => {
    const a = me(locals);
    const f = await request.formData();
    const [current, password, confirm] = ['current', 'password', 'confirm'].map((k) => String(f.get(k) ?? ''));
    if (a.passwordHash) {
      const r = await attemptLogin(resolveClientIp(request, getClientAddress), () => verifyPassword(current, a.passwordHash!));
      if (!r.ok) return r.reason === 'locked' ? fail(429, { sec: 'Too many attempts. Try again later.' }) : bad('Current password is wrong');
    } else if (!isRecentSignIn(getSharedDb(), locals.sessionId)) return bad(REAUTH_MESSAGE);
    if (password.length < MIN_PASSWORD) return bad(`Use at least ${MIN_PASSWORD} characters`);
    if (password !== confirm) return bad('The two passwords differ');
    const db = getSharedDb();
    updateAccount(db, a.id, { passwordHash: hashPassword(password) });
    db.prepare(`DELETE FROM sessions WHERE account_id = ? AND id IS NOT ?`).run(a.id, locals.sessionId);
    return { secDone: 'Password saved' };
  },
  removePassword: ({ locals }) => {
    const a = me(locals);
    if (!isRecentSignIn(getSharedDb(), locals.sessionId)) return bad(REAUTH_MESSAGE);
    if (!a.discordId) return bad('Link Discord before removing the password');
    updateAccount(getSharedDb(), a.id, { passwordHash: null });
    return { secDone: 'Password removed' };
  },
  unlinkDiscord: ({ locals }) => {
    const a = me(locals);
    if (!isRecentSignIn(getSharedDb(), locals.sessionId)) return bad(REAUTH_MESSAGE);
    if (!a.passwordHash) return bad('Set a password before unlinking Discord');
    updateAccount(getSharedDb(), a.id, { discordId: null });
    return { secDone: 'Discord unlinked' };
  },
  turnOffTotp: async ({ request, locals, getClientAddress }) => {
    const a = me(locals);
    const db = getSharedDb();
    if (!a.totpSecret) return bad('Two-step sign-in is already off');
    if (!canTurnOffTotp(a)) return bad('Remove the password before turning off two-step sign-in');
    const code = String((await request.formData()).get('code') ?? '');
    const r = await attemptLogin(resolveClientIp(request, getClientAddress), async () => verifyCode(db, a, code));
    if (!r.ok) return r.reason === 'locked' ? fail(429, { sec: 'Too many attempts. Try again later.' }) : bad('That code did not work');
    disableTotp(db, a.id);
    return { secDone: 'Two-step sign-in is off' };
  },
  signOutSession: async (event) => {
    const a = me(event.locals);
    const id = Number((await event.request.formData()).get('sessionId'));
    if (id === event.locals.sessionId) {
      endSession(event);
      redirect(303, '/login');
    }
    signOutSession(getSharedDb(), a.id, id);
    return { secDone: 'Signed out' };
  },
  signOutEverywhere: ({ locals, cookies }) => {
    const a = me(locals);
    const db = getSharedDb();
    signOutEverywhere(db, a.id);
    clearTrustedDevices(db, a.id);
    cookies.delete(SESSION_COOKIE_NAME, cookieOpts);
    redirect(303, '/login');
  }
};
