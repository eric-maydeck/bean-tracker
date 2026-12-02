import { error, redirect } from '@sveltejs/kit';
import { randomBytes } from 'node:crypto';
import type { RequestHandler } from './$types';
import { safeRedirectTarget } from '#lib/server/auth.ts';
import { authorizeUrl, COOKIE_OPTS, discordConfigured, OAUTH_COOKIE, pkce } from '#lib/server/discord.ts';
import { linkResult } from '#lib/server/discordLink.ts';
import { getSharedDb, signupMode } from '#lib/server/sharedDb.ts';
import { isRecentSignIn } from '#lib/server/sessions.ts';
import { signValue } from '#lib/server/signedCookie.ts';

export const GET: RequestHandler = ({ url, cookies, locals }) => {
  if (!discordConfigured()) error(404);
  const intent = url.searchParams.get('intent') ?? 'signin';
  if (intent === 'link' && !locals.account) redirect(303, '/login');
  // The setup wizard links Discord on its sign-in step; only `return=setup` counts, and the target is built here, never from the URL.
  const back = intent === 'link' && url.searchParams.get('return') === 'setup' ? 'setup' : undefined;
  if (intent === 'link' && !isRecentSignIn(getSharedDb(), locals.sessionId)) redirect(303, linkResult(locals.account!.username, 'reauth', back));
  const { verifier, challenge } = pkce();
  const state = randomBytes(16).toString('base64url');
  const redirectTo = safeRedirectTarget(url.searchParams.get('redirectTo'), '');
  cookies.set(OAUTH_COOKIE, signValue({ state, verifier, intent, redirectTo, ...(back && { back }), remember: url.searchParams.get('remember') === '1', ...(intent === 'link' && { accountId: locals.account!.id }) }, 600_000), COOKIE_OPTS);
  // The server list is only needed to decide a sign-up, never to link.
  const scopes = intent !== 'link' && signupMode(getSharedDb()) === 'discord_server' ? ['identify', 'guilds'] : ['identify'];
  redirect(303, authorizeUrl(url.origin, state, challenge, scopes), { external: true });
};
