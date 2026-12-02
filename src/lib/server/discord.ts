import { dev } from '$app/env';
import { createHash, randomBytes } from 'node:crypto';

export const OAUTH_COOKIE = 'bt_oauth';
// Shared by `bt_oauth` and the `bt_signup` hand-off cookie (10 min).
export const COOKIE_OPTS = { path: '/', secure: !dev, httpOnly: true, sameSite: 'lax', maxAge: 600 } as const;

const TIMEOUT = () => AbortSignal.timeout(10_000);
const API = 'https://discord.com/api';

export const discordConfigured = (): boolean => !!process.env.DISCORD_CLIENT_ID && !!process.env.DISCORD_CLIENT_SECRET;

/** The message for a `?discord=` code on / or /login (set by login/discord/callback). */
export function discordErrorFor(code: string | null): string | null {
  return code === 'none'
    ? 'No account for this Discord user. Sign-up is invite-only for now.'
    : code === 'denied'
      ? "This Discord account can't sign in here."
      : code === 'failed'
        ? 'Discord sign-in failed. Try again.'
        : null;
}

const redirectUri = (origin: string) => `${origin}/login/discord/callback`;

export function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

export function authorizeUrl(origin: string, state: string, challenge: string, scopes: string[]): string {
  const p = new URLSearchParams({
    client_id: process.env.DISCORD_CLIENT_ID ?? '', response_type: 'code', redirect_uri: redirectUri(origin), scope: scopes.join(' '),
    state, code_challenge: challenge, code_challenge_method: 'S256'
  });
  return `https://discord.com/oauth2/authorize?${p}`;
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(`Discord responded ${res.status}`);
  return (await res.json()) as T;
}

export async function exchangeCode(origin: string, code: string, verifier: string): Promise<string> {
  const body = new URLSearchParams({
    client_id: process.env.DISCORD_CLIENT_ID ?? '', client_secret: process.env.DISCORD_CLIENT_SECRET ?? '', grant_type: 'authorization_code',
    code, redirect_uri: redirectUri(origin), code_verifier: verifier
  });
  const r = await json<{ access_token: string }>(
    await fetch(`${API}/oauth2/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString(), signal: TIMEOUT() })
  );
  return r.access_token;
}

const authed = (token: string) => ({ headers: { authorization: `Bearer ${token}` }, signal: TIMEOUT() });

export async function fetchDiscordUser(token: string): Promise<{ id: string; username: string; globalName: string | null }> {
  const u = await json<{ id: string; username: string; global_name?: string | null }>(await fetch(`${API}/users/@me`, authed(token)));
  return { id: u.id, username: u.username, globalName: u.global_name ?? null };
}

export async function fetchGuildIds(token: string): Promise<string[]> {
  return (await json<{ id: string }[]>(await fetch(`${API}/users/@me/guilds`, authed(token)))).map((g) => g.id);
}
