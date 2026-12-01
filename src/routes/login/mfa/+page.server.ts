import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getAccount } from '#lib/server/accounts.ts';
import { safeRedirectTarget } from '#lib/server/auth.ts';
import { attemptLogin, resolveClientIp } from '#lib/server/loginRateLimit.ts';
import { mustSetUpTotp, trustDevice, verifyCode } from '#lib/server/mfa.ts';
import { startSession } from '#lib/server/sessions.ts';
import { MFA_COOKIE, TRUSTED_COOKIE, TRUST_COOKIE_OPTS, type MfaPending } from '#lib/server/signIn.ts';
import { readSigned } from '#lib/server/signedCookie.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';

const pending = (cookies: { get(k: string): string | undefined }) => readSigned<MfaPending>(cookies.get(MFA_COOKIE));

export const load: PageServerLoad = ({ cookies }) => {
  if (!pending(cookies)) redirect(303, '/login');
};

export const actions: Actions = {
  default: async (event) => {
    const p = pending(event.cookies);
    const db = getSharedDb();
    const account = p && getAccount(db, p.accountId);
    if (!p || !account || account.status !== 'active') redirect(303, '/login');
    const form = await event.request.formData();
    const code = String(form.get('code') ?? '');
    const r = await attemptLogin(resolveClientIp(event.request, event.getClientAddress), async () => verifyCode(db, account, code));
    if (!r.ok) {
      return r.reason === 'locked' ? fail(429, { error: 'Too many attempts. Try again later.' }) : fail(400, { error: 'That code did not work' });
    }
    if (form.get('trust') != null) event.cookies.set(TRUSTED_COOKIE, trustDevice(db, account.id), TRUST_COOKIE_OPTS);
    event.cookies.delete(MFA_COOKIE, { path: '/' });
    startSession(event, account.id, p.method, p.remember);
    redirect(303, mustSetUpTotp(account, p.method) ? '/account/security/totp' : safeRedirectTarget(p.redirectTo));
  }
};
