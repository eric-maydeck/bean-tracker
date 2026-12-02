import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getAccount, updateAccount } from '#lib/server/accounts.ts';
import { hashPassword } from '#lib/server/auth.ts';
import { consumeLink, findLiveLink } from '#lib/server/links.ts';
import { checkPassword } from '#lib/server/passwordRules.ts';
import { clearTrustedDevices } from '#lib/server/mfa.ts';
import { signOutEverywhere } from '#lib/server/sessions.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { completeSignIn } from '#lib/server/signIn.ts';

const GONE = 'This link has expired or been used';

export const load: PageServerLoad = ({ params }) => ({ live: !!findLiveLink(getSharedDb(), params.token, 'reset') });

export const actions: Actions = {
  default: async (event) => {
    const db = getSharedDb();
    const link = findLiveLink(db, event.params.token, 'reset');
    const account = link?.accountId != null ? getAccount(db, link.accountId) : null;
    if (!link || !account || account.status !== 'active') return fail(400, { error: GONE });
    const f = await event.request.formData();
    const password = String(f.get('password') ?? '');
    const weak = await checkPassword(password, { username: account.username, name: account.displayName });
    if (weak) return fail(400, { pwError: weak });
    if (password !== String(f.get('password2') ?? '')) return fail(400, { error: 'The passwords do not match' });
    // Consume first: only the winner of a double submit resets.
    if (!consumeLink(db, event.params.token, 'reset')) return fail(400, { error: GONE });
    updateAccount(db, account.id, { passwordHash: hashPassword(password) });
    clearTrustedDevices(db, account.id);
    signOutEverywhere(db, account.id);
    completeSignIn(event, getAccount(db, account.id)!, 'reset', { remember: false, redirectTo: '' });
  }
};
