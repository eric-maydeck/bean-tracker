import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import { getAccount } from './accounts.ts';
import { getSharedDb } from './sharedDb.ts';
import { getDb, InvalidTimeZoneError, InvalidSettingError } from './db.ts';
import { requireOwner } from './auth.ts';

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
