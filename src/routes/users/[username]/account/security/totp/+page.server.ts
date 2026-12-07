import { error, fail, redirect } from '@sveltejs/kit';
import { VIEW_AS_REFUSAL } from '#lib/server/viewAsLimits.ts';
import { dev } from '$app/env';
import { randomBytes } from 'node:crypto';
import QRCode from 'qrcode';
import type { Actions, PageServerLoad } from './$types';
import { getAccount } from '#lib/server/accounts.ts';
import { safeRedirectTarget } from '#lib/server/auth.ts';
import { attemptLogin, resolveClientIp } from '#lib/server/loginRateLimit.ts';
import { enableTotp, verifyCode } from '#lib/server/mfa.ts';
import { readSigned, signValue } from '#lib/server/signedCookie.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { base32Decode, base32Encode, matchStep, otpauthUri } from '#lib/server/totp.ts';

const COOKIE = 'bt_totp_setup';

type Jar = { get(k: string): string | undefined; set(k: string, v: string, o: object): void };
function secretFor(cookies: Jar, accountId: number): string {
  const have = readSigned<{ s: string; accountId: number }>(cookies.get(COOKIE));
  if (have && have.accountId === accountId) return have.s;
  const s = base32Encode(randomBytes(20));
  cookies.set(COOKIE, signValue({ s, accountId }, 10 * 60_000), { path: '/', secure: !dev, httpOnly: true, sameSite: 'lax', maxAge: 600 });
  return s;
}

export const load: PageServerLoad = async ({ locals, cookies, url, params }) => {
  params.username; // rerun when the account in the url changes
  // Viewing as someone: the layout answers 403, but loads run alongside it, and this one would mint the setup secret.
  if (locals.viewAsBlocked) error(403, VIEW_AS_REFUSAL);
  if (!locals.account) redirect(303, '/login');
  if (!locals.canEdit) redirect(303, `/users/${locals.account.username}/account/security/totp${url.search}`); // your own setup lives under your own url
  const secret = secretFor(cookies, locals.account.id);
  const uri = otpauthUri(locals.account.username, secret);
  // A QR so a phone can scan the key off a laptop screen.
  const qr = await QRCode.toDataURL(uri, { margin: 1, width: 200 });
  return { totpOn: !!getAccount(getSharedDb(), locals.account.id)?.totpSecret, secret, grouped: secret.match(/.{1,4}/g)!.join(' '), uri, qr, next: safeRedirectTarget(url.searchParams.get('next'), `/users/${locals.account.username}/coffees`) };
};

export const actions: Actions = {
  default: async ({ request, locals, cookies, getClientAddress }) => {
    if (!locals.account) redirect(303, '/login');
    const db = getSharedDb();
    const account = getAccount(db, locals.account.id);
    const secret = secretFor(cookies, locals.account.id);
    const f = await request.formData();
    const code = String(f.get('code') ?? '');
    const ip = resolveClientIp(request, getClientAddress);
    const denied = (r: { reason?: string }) =>
      r.reason === 'locked' ? fail(429, { error: 'Too many attempts. Try again later.' }) : fail(400, { error: 'That code did not work' });
    // Replacing a working authenticator needs a current code (or a recovery code) first.
    if (account?.totpSecret) {
      // Check the new key's code first (no side effects), so a typo there doesn't spend the current code.
      if (matchStep(base32Decode(secret), code, null) === null) return denied({});
      const c = await attemptLogin('code', ip, String(account.id), async () => verifyCode(db, account, String(f.get('current') ?? '')));
      if (!c.ok) return denied(c);
    }
    let codes = null as string[] | null;
    const r = await attemptLogin('code', ip, String(locals.account!.id), async () => !!(codes = enableTotp(db, locals.account!.id, secret, code)));
    if (!r.ok) return denied(r);
    db.prepare(`UPDATE sessions SET needs_totp_setup = 0 WHERE account_id = ?`).run(locals.account.id);
    locals.needsTotpSetup = false;
    cookies.delete(COOKIE, { path: '/', secure: !dev });
    return { codes };
  }
};
