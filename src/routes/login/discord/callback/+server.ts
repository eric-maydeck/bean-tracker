import { error, redirect } from '@sveltejs/kit';
import { timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from './$types';
import { findByDiscordId, updateAccount } from '#lib/server/accounts.ts';
import { COOKIE_OPTS, discordConfigured, exchangeCode, fetchDiscordUser, fetchGuildIds, OAUTH_COOKIE } from '#lib/server/discord.ts';
import { linkResult } from '#lib/server/discordLink.ts';
import { findLiveLink } from '#lib/server/links.ts';
import { completeSignIn } from '#lib/server/signIn.ts';
import { getSetting, getSharedDb, signupMode } from '#lib/server/sharedDb.ts';
import { readSigned, signValue } from '#lib/server/signedCookie.ts';

type Oauth = { state: string; verifier: string; intent: string; redirectTo: string; accountId?: number; remember?: boolean; back?: 'setup' };

export const GET: RequestHandler = async (event) => {
  if (!discordConfigured()) error(404);
  const { url, cookies, locals } = event;
  const saved = readSigned<Oauth>(cookies.get(OAUTH_COOKIE));
  cookies.delete(OAUTH_COOKIE, COOKIE_OPTS);
  if (!saved) redirect(303, '/login?discord=failed');
  const code = url.searchParams.get('code');
  const fail = saved.intent === 'link' && locals.account ? linkResult(locals.account.username, 'failed', saved.back) : '/login?discord=failed';
  const state = Buffer.from(url.searchParams.get('state') ?? '');
  const want = Buffer.from(saved.state);
  if (!code || state.length !== want.length || !timingSafeEqual(state, want)) redirect(303, fail);

  const db = getSharedDb();
  const mode = signupMode(db);
  const guild = getSetting(db, 'discord_guild_id');
  const inviteToken = saved.intent.startsWith('invite:') ? saved.intent.slice(7) : null;
  let user: Awaited<ReturnType<typeof fetchDiscordUser>>;
  let inGuild = false;
  try {
    const token = await exchangeCode(url.origin, code, saved.verifier);
    user = await fetchDiscordUser(token);
    // Only a stranger without a live invite needs the server check.
    if (saved.intent !== 'link' && mode === 'discord_server' && guild && !findByDiscordId(db, user.id)) {
      inGuild = (await fetchGuildIds(token)).includes(guild);
    }
  } catch (e) {
    console.error('Discord sign-in failed', e);
    redirect(303, fail);
  }

  if (saved.intent === 'link') {
    if (!locals.account) redirect(303, '/login');
    if (saved.accountId !== locals.account.id) redirect(303, fail);
    const owner = findByDiscordId(db, user.id);
    if (owner && owner.id !== locals.account.id) redirect(303, linkResult(locals.account.username, 'taken', saved.back));
    updateAccount(db, locals.account.id, { discordId: user.id });
    redirect(303, linkResult(locals.account.username, 'linked', saved.back));
  }

  const known = findByDiscordId(db, user.id);
  if (known) {
    if (known.status !== 'active') redirect(303, '/login?discord=denied');
    completeSignIn(event, known, 'discord', { remember: !!saved.remember, redirectTo: saved.redirectTo });
  }

  const invited = !!inviteToken && !!findLiveLink(db, inviteToken, 'invite');
  if (!invited && mode !== 'open' && !inGuild) redirect(303, mode === 'discord_server' ? '/login?discord=denied' : '/login?discord=none');
  cookies.set(
    'bt_signup',
    signValue({ discordId: user.id, discordName: user.globalName ?? user.username, inviteToken: invited ? inviteToken : null }, 600_000),
    COOKIE_OPTS
  );
  redirect(303, '/signup');
};
