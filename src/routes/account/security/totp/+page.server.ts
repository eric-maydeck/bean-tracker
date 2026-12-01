import { fail, redirect } from '@sveltejs/kit';
import { dev } from '$app/env';
import { randomBytes } from 'node:crypto';
import type { Actions, PageServerLoad } from './$types';
import { getAccount } from '#lib/server/accounts.ts';
import { attemptLogin, resolveClientIp } from '#lib/server/loginRateLimit.ts';
import { enableTotp } from '#lib/server/mfa.ts';
import { readSigned, signValue } from '#lib/server/signedCookie.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { base32Encode, otpauthUri } from '#lib/server/totp.ts';

const COOKIE = 'bt_totp_setup';

type Jar = { get(k: string): string | undefined; set(k: string, v: string, o: object): void };
function secretFor(cookies: Jar, accountId: number): string {
  const have = readSigned<{ s: string; accountId: number }>(cookies.get(COOKIE));
  if (have && have.accountId === accountId) return have.s;
  const s = base32Encode(randomBytes(20));
  cookies.set(COOKIE, signValue({ s, accountId }, 10 * 60_000), { path: '/', secure: !dev, httpOnly: true, sameSite: 'lax', maxAge: 600 });
  return s;
}

export const load: PageServerLoad = ({ locals, cookies }) => {
  if (!locals.account) redirect(303, '/login');
  const secret = secretFor(cookies, locals.account.id);
  return { secret, grouped: secret.match(/.{1,4}/g)!.join(' '), uri: otpauthUri(locals.account.username, secret) };
};

export const actions: Actions = {
  default: async ({ request, locals, cookies, getClientAddress }) => {
    if (!locals.account) redirect(303, '/login');
    const db = getSharedDb();
    if (getAccount(db, locals.account.id)?.totpSecret) return fail(400, { error: 'Two-step sign-in is already on' });
    const secret = secretFor(cookies, locals.account.id);
    const code = String((await request.formData()).get('code') ?? '');
    let codes = null as string[] | null;
    const r = await attemptLogin(resolveClientIp(request, getClientAddress), async () => !!(codes = enableTotp(db, locals.account!.id, secret, code)));
    if (!r.ok) return r.reason === 'locked' ? fail(429, { error: 'Too many attempts. Try again later.' }) : fail(400, { error: 'That code did not work' });
    db.prepare(`UPDATE sessions SET needs_totp_setup = 0 WHERE account_id = ?`).run(locals.account.id);
    locals.needsTotpSetup = false;
    cookies.delete(COOKIE, { path: '/' });
    return { codes };
  }
};
