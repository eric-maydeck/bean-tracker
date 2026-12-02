import { fail, redirect } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { COOKIE_OPTS } from '#lib/server/discord.ts';
import { createAccount, findByDiscordId, suggestUsername, usernameProblem, type Role } from '#lib/server/accounts.ts';
import { withAccount, getDb } from '#lib/server/db.ts';
import { startSetup } from '#lib/server/setup.ts';
import { checkPassword } from '#lib/server/passwordRules.ts';
import { hashPassword } from '#lib/server/auth.ts';
import { consumeLink, findLiveLink } from '#lib/server/links.ts';
import { getSharedDb, signupMode } from '#lib/server/sharedDb.ts';
import { readSigned } from '#lib/server/signedCookie.ts';
import { completeSignIn } from '#lib/server/signIn.ts';

type DiscordSignup = { discordId: string; discordName: string; inviteToken: string | null };

/** Where this visitor signs up from: a live invite (form field or query) and/or the Discord handoff cookie. */
function source(event: RequestEvent, inviteParam: string | null, passwordForm = false) {
  const db = getSharedDb();
  // The Discord form has no password field, so a posted password means a password signup: ignore a stale handoff cookie.
  const discord = passwordForm ? null : readSigned<DiscordSignup>(event.cookies.get('bt_signup'));
  const invite = inviteParam ?? discord?.inviteToken ?? null;
  const link = invite ? findLiveLink(db, invite, 'invite') : null;
  // Invite mode needs a live invite either way; the other modes are Discord only.
  const ok = signupMode(db) === 'invite' ? !!link : !!discord;
  return { discord, invite, link, ok };
}

export const load: PageServerLoad = (event) => {
  if (event.locals.account) return { alreadySignedUp: event.locals.account.username, closed: null, invite: null, discordName: null, username: '', displayName: '' };
  const s = source(event, event.url.searchParams.get('invite'));
  if (!s.ok) {
    if (signupMode(getSharedDb()) !== 'invite') return { closed: 'discord' as const };
    return { closed: s.invite ? ('expired' as const) : ('invite-only' as const) };
  }
  return {
    closed: null,
    invite: s.link ? s.invite : null,
    discordName: s.discord?.discordName ?? null,
    username: s.discord ? suggestUsername(s.discord.discordName) : '',
    displayName: s.discord?.discordName ?? ''
  };
};

export const actions: Actions = {
  default: async (event) => {
    if (event.locals.account) return fail(400, { error: 'You already have an account', username: '', displayName: null }); // a stale form must not make a second one
    const db = getSharedDb();
    const f = await event.request.formData();
    const s = source(event, String(f.get('invite') ?? '') || null, f.has('password'));
    if (!s.ok) redirect(303, '/login');
    const username = String(f.get('username') ?? '').trim().toLowerCase();
    const displayName = String(f.get('displayName') ?? '').trim() || null;
    const password = String(f.get('password') ?? '');
    const values = { username, displayName };
    const problem = usernameProblem(username);
    if (problem) return fail(400, { error: problem, ...values });
    if (s.discord) {
      if (findByDiscordId(db, s.discord.discordId)) redirect(303, '/login');
    } else {
      const weak = await checkPassword(password, { username, name: displayName });
      if (weak) return fail(400, { pwError: weak, ...values });
      if (password !== String(f.get('password2') ?? '')) return fail(400, { error: 'The passwords do not match', ...values });
    }
    // Consume first: only the winner of a double submit gets an account.
    if (s.link && !consumeLink(db, s.invite!, 'invite')) return fail(400, { error: 'This link has expired or been used', ...values });
    const role: Role = s.link ? s.link.role : 'user';
    const account = createAccount(db, {
      username,
      displayName,
      role,
      discordId: s.discord?.discordId ?? null,
      passwordHash: s.discord ? null : hashPassword(password)
    });
    if (s.discord) event.cookies.delete('bt_signup', COOKIE_OPTS);
    withAccount(account.id, () => startSetup(getDb())); // opens (creates) the account db; the wizard starts empty
    // completeSignIn still routes TOTP setup first and carries this as next=
    completeSignIn(event, account, s.discord ? 'discord' : 'invite', { remember: false, redirectTo: `/users/${username}/setup` });
  }
};
