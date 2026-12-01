import { dev } from '$app/env';
import { redirect, type RequestEvent } from '@sveltejs/kit';
import type { Account } from './accounts.ts';
import { safeRedirectTarget } from './auth.ts';
import { isTrusted, mustSetUpTotp, needsCode } from './mfa.ts';
import { startSession } from './sessions.ts';
import { signValue } from './signedCookie.ts';
import { getSharedDb } from './sharedDb.ts';

export type SignInMethod = 'password' | 'discord' | 'reset' | 'invite';
export type MfaPending = { accountId: number; method: SignInMethod; remember: boolean; redirectTo: string };

export const MFA_COOKIE = 'bt_mfa';
export const TRUSTED_COOKIE = 'bt_trusted';
export const TRUST_COOKIE_OPTS = { path: '/', secure: !dev, httpOnly: true, sameSite: 'lax', maxAge: 30 * 24 * 3600 } as const;

/** Where to send an account that must set up TOTP first, carrying its original target. */
export function afterSignIn(account: Account, method: SignInMethod, redirectTo: string): string {
  const home = `/users/${account.username}`;
  const target = safeRedirectTarget(redirectTo, `${home}/coffees`);
  return mustSetUpTotp(account, method) ? `${home}/account/security/totp?next=${encodeURIComponent(target)}` : target;
}

/** Every sign-in method ends here; the caller has already refused disabled accounts. */
export function completeSignIn(
  event: RequestEvent, account: Account, method: SignInMethod, opts: { remember: boolean; redirectTo: string }
): never {
  if (needsCode(account) && !isTrusted(getSharedDb(), account.id, event.cookies.get(TRUSTED_COOKIE))) {
    const pending: MfaPending = { accountId: account.id, method, ...opts };
    event.cookies.set(MFA_COOKIE, signValue(pending, 5 * 60_000), { path: '/', secure: !dev, httpOnly: true, sameSite: 'lax', maxAge: 300 });
    redirect(303, '/login/mfa');
  }
  startSession(event, account.id, method, opts.remember);
  redirect(303, afterSignIn(account, method, opts.redirectTo));
}
