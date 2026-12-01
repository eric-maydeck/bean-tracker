import { createHash } from 'node:crypto';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { authorizeUrl, discordConfigured, exchangeCode, fetchDiscordUser, fetchGuildIds, pkce } from './discord.ts';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('discord', () => {
  it('discordConfigured needs both env vars', () => {
    vi.stubEnv('DISCORD_CLIENT_ID', '');
    vi.stubEnv('DISCORD_CLIENT_SECRET', '');
    expect(discordConfigured()).toBe(false);
    vi.stubEnv('DISCORD_CLIENT_ID', 'id');
    expect(discordConfigured()).toBe(false);
    vi.stubEnv('DISCORD_CLIENT_SECRET', 's');
    expect(discordConfigured()).toBe(true);
  });

  it('PKCE: challenge = base64url(sha256(verifier))', () => {
    const { verifier, challenge } = pkce();
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
  });

  it('authorizeUrl carries state, challenge, scopes and the callback uri, without prompt', () => {
    vi.stubEnv('DISCORD_CLIENT_ID', 'cid');
    const u = new URL(authorizeUrl('https://x.test', 'st', 'ch', ['identify', 'guilds']));
    expect(u.origin + u.pathname).toBe('https://discord.com/oauth2/authorize');
    expect(Object.fromEntries(u.searchParams)).toEqual({
      client_id: 'cid', response_type: 'code', redirect_uri: 'https://x.test/login/discord/callback', scope: 'identify guilds',
      state: 'st', code_challenge: 'ch', code_challenge_method: 'S256'
    });
  });

  it('exchangeCode posts the code and verifier; API helpers map responses', async () => {
    vi.stubEnv('DISCORD_CLIENT_ID', 'cid');
    vi.stubEnv('DISCORD_CLIENT_SECRET', 'sec');
    const f = vi.fn(async (url: string) =>
      Response.json(
        url.endsWith('/token') ? { access_token: 'tok' } : url.endsWith('/guilds') ? [{ id: 'g1' }, { id: 'g2' }] : { id: '7', username: 'u', global_name: null }
      )
    );
    vi.stubGlobal('fetch', f);
    expect(await exchangeCode('https://x.test', 'c0de', 'ver')).toBe('tok');
    const body = new URLSearchParams((f.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(body.get('code')).toBe('c0de');
    expect(body.get('code_verifier')).toBe('ver');
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(await fetchDiscordUser('tok')).toEqual({ id: '7', username: 'u', globalName: null });
    expect(await fetchGuildIds('tok')).toEqual(['g1', 'g2']);
  });

  it('a non-ok response throws', async () => {
    vi.stubGlobal('fetch', async () => new Response('no', { status: 401 }));
    await expect(fetchDiscordUser('t')).rejects.toThrow();
  });
});
