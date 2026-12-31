import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import { getAccount } from './accounts.ts';
import { getSharedDb } from './sharedDb.ts';
import { getDb, InvalidTimeZoneError, InvalidSettingError } from './db.ts';
import { checkPassword } from './passwordRules.ts';
import { hashPassword, requireOwner, verifyPassword } from './auth.ts';
import { attemptLogin, resolveClientIp } from './loginRateLimit.ts';
import { deleteSessions, isRecentSignIn } from './sessions.ts';
import { updateAccount } from './accounts.ts';
import { clearTrustedDevices } from './mfa.ts';

/** The guard every account subpage's load runs: signed out goes to sign-in (and back), another account's page is a 403. */
export function requireAccountPage(locals: App.Locals, url: URL) {
  if (!locals.account) redirect(303, `/login?redirectTo=${encodeURIComponent(url.pathname + url.search)}`);
  if (!locals.canEdit) error(403, 'This section is private');
  return locals.account;
}

/** The signed-in account's own row, for actions that work on it (any role). */
export function me(locals: App.Locals) {
  const a = locals.account && getAccount(getSharedDb(), locals.account.id);
  if (!a) error(401, 'Unauthorized');
  return a;
}

// One select's save: the form field is named `value`; an unknown value is a 400 (the setters validate).
export async function saveSetting({ request, locals }: RequestEvent, name: string, set: (db: ReturnType<typeof getDb>, v: string) => void) {
  requireOwner(locals);
  const v = String((await request.formData()).get('value') ?? '');
  try {
    set(getDb(), v);
  } catch (err) {
    if (err instanceof InvalidTimeZoneError || err instanceof InvalidSettingError) return fail(400, { settingError: `Unknown ${name} value`, setting: name });
    throw err;
  }
  return { settingSaved: true as const };
}

export const REAUTH_MESSAGE = 'For your security, sign in again to do this.';

/** Set or change the signed-in account's password (Sign-in and security, and the setup wizard's sign-in step). Failures are { sec: message }. */
export async function setPasswordAction({ request, locals, getClientAddress }: RequestEvent) {
  const bad = (sec: string) => fail(400, { sec });
  const a = me(locals);
  const f = await request.formData();
  const [current, password, confirm] = ['current', 'password', 'confirm'].map((k) => String(f.get(k) ?? ''));
  if (a.passwordHash) {
    const r = await attemptLogin('password', resolveClientIp(request, getClientAddress), a.username, () => verifyPassword(current, a.passwordHash!));
    if (!r.ok) return r.reason === 'locked' ? fail(429, { sec: 'Too many attempts. Try again later.' }) : bad('Current password is wrong');
  } else if (!isRecentSignIn(getSharedDb(), locals.sessionId)) return bad(REAUTH_MESSAGE);
  const weak = await checkPassword(password, { username: a.username, name: a.displayName });
  if (weak) return fail(400, { pwError: weak });
  if (password !== confirm) return bad('The two passwords differ');
  const db = getSharedDb();
  updateAccount(db, a.id, { passwordHash: hashPassword(password) });
  deleteSessions(db, 'account_id = ? AND id IS NOT ?', [a.id, locals.sessionId ?? -1], 'signed_out');
  clearTrustedDevices(db, a.id);
  db.prepare(`UPDATE sessions SET needs_password_change = 0 WHERE id = ?`).run(locals.sessionId);
  locals.needsPasswordChange = false;
  return { secDone: 'Password saved' };
}
