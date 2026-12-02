import { describe, it, expect, beforeEach } from 'vitest';

process.env.SESSION_SECRET = 'test-secret';

import { getSharedDb, resetSharedDbForTests, setSetting } from '#lib/server/sharedDb.ts';
import { createAccount, findByUsername, renameAccount } from '#lib/server/accounts.ts';
import { consumeLink, createLink } from '#lib/server/links.ts';
import { signValue } from '#lib/server/signedCookie.ts';
import { withAccount, getDb } from '#lib/server/db.ts';
import { setupDone } from '#lib/server/setup.ts';
import { actions, load } from './+page.server';

const GOOD = 'Quiet-Heron-Pours-7';
const mk = (jar: Map<string, string>, url: string, fields?: Record<string, string>, locals: object = {}) => {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields ?? {})) body.set(k, v);
  return {
    url: new URL(url),
    locals,
    request: new Request(url, { method: 'POST', body }),
    cookies: { get: (k: string) => jar.get(k), set: (k: string, v: string) => void jar.set(k, v), delete: (k: string) => void jar.delete(k) },
    getClientAddress: () => '5.5.5.5'
  } as never;
};
const caught = async (p: () => unknown) => {
  try {
    return await p();
  } catch (e) {
    return e;
  }
};
const post = async (fields: Record<string, string>, jar = new Map<string, string>(), locals: object = {}) => ({
  result: await caught(() => (actions.default as (e: unknown) => unknown)(mk(jar, 'http://x/signup', fields, locals))),
  jar
});
const doLoad = (url: string, jar = new Map<string, string>(), locals: object = {}) => caught(() => (load as (e: unknown) => unknown)(mk(jar, url, undefined, locals)));
const invite = (role: 'user' | 'admin' = 'user') => createLink(getSharedDb(), { kind: 'invite', role, createdBy: null });
const discordJar = (inviteToken: string | null = null) =>
  new Map([['bt_signup', signValue({ discordId: 'd1', discordName: 'Cool Name!', inviteToken }, 60_000)]]);
const sessions = () => (getSharedDb().prepare(`SELECT COUNT(*) AS n FROM sessions`).get() as { n: number }).n;

beforeEach(() => resetSharedDbForTests());

describe('signed in', () => {
  const me = { account: { id: 1, username: 'amy' } };
  it('load says so and leaves the invite live; the action refuses and creates nothing', async () => {
    const t = invite();
    expect(await doLoad(`http://x/signup?invite=${t}`, new Map(), me)).toMatchObject({ alreadySignedUp: 'amy' });
    const r = await post({ invite: t, username: 'newbie', password: GOOD, password2: GOOD }, new Map(), me);
    expect(r.result).toMatchObject({ status: 400 });
    expect(findByUsername(getSharedDb(), 'newbie')).toBeNull();
    expect(await doLoad(`http://x/signup?invite=${t}`)).toMatchObject({ closed: null, invite: t }); // still live for someone signed out
  });
});

describe('signup load', () => {
  it('reports a closed page (no redirect) with no invite, or a dead one', async () => {
    expect(await doLoad('http://x/signup')).toMatchObject({ closed: 'invite-only' });
    expect(await doLoad('http://x/signup?invite=bad')).toMatchObject({ closed: 'expired' });
  });
  it('outside invite mode the closed page points at Discord, even with a dead invite', async () => {
    setSetting(getSharedDb(), 'signup_mode', 'open');
    expect(await doLoad('http://x/signup')).toMatchObject({ closed: 'discord' });
    expect(await doLoad('http://x/signup?invite=bad')).toMatchObject({ closed: 'discord' });
  });
  it('Discord route: display name defaults to the Discord name', async () => {
    setSetting(getSharedDb(), 'signup_mode', 'open');
    expect(await doLoad('http://x/signup', discordJar())).toMatchObject({ displayName: 'Cool Name!' });
  });
  it('prefills the username from the Discord name (open mode)', async () => {
    setSetting(getSharedDb(), 'signup_mode', 'open');
    expect(await doLoad('http://x/signup', discordJar())).toMatchObject({ username: 'coolname', discordName: 'Cool Name!' });
  });
  it('invite mode refuses a Discord cookie without a live invite', async () => {
    expect(await doLoad('http://x/signup', discordJar())).toMatchObject({ closed: 'invite-only' });
  });
});

describe('password signup with an invite', () => {
  it('shows username problems', async () => {
    const t = invite();
    expect((await post({ invite: t, username: 'ab', password: GOOD, password2: GOOD })).result).toMatchObject({ status: 400 });
    expect((await post({ invite: t, username: 'login', password: GOOD, password2: GOOD })).result).toMatchObject({
      data: { error: 'That name is reserved' }
    });
  });
  it('refuses a name another account holds after a rename', async () => {
    const db = getSharedDb();
    renameAccount(db, createAccount(db, { username: 'oldname', role: 'user' }).id, 'newname');
    expect((await post({ invite: invite(), username: 'oldname', password: GOOD, password2: GOOD })).result).toMatchObject({ data: { error: 'That name is taken' } });
  });
  it('refuses a short or mismatched password', async () => {
    const t = invite();
    expect((await post({ invite: t, username: 'newbie', password: 'short', password2: 'short' })).result).toMatchObject({ status: 400, data: { pwError: 'Use at least 12 characters' } });
    expect((await post({ invite: t, username: 'newbie', password: GOOD, password2: GOOD + 'x' })).result).toMatchObject({ status: 400 });
    expect(findByUsername(getSharedDb(), 'newbie')).toBeNull();
  });
  it('creates the account with the invite role, consumes it and signs in', async () => {
    const t = invite('admin');
    const { result, jar } = await post({ invite: t, username: 'Newbie', displayName: 'N', password: GOOD, password2: GOOD });
    expect(result).toMatchObject({ status: 303, location: '/users/newbie/account/security/totp?next=%2Fusers%2Fnewbie%2Fsetup' }); // admin: TOTP first, then the wizard
    expect(findByUsername(getSharedDb(), 'newbie')).toMatchObject({ role: 'admin', displayName: 'N' });
    expect(jar.get('bt_session')).toBeTruthy();
    expect(consumeLink(getSharedDb(), t, 'invite')).toBe(false);
  });
  it('password sign-up goes to the wizard and starts it', async () => {
    const { result } = await post({ invite: invite(), username: 'wiz', password: GOOD, password2: GOOD });
    expect(result).toMatchObject({ status: 303, location: '/users/wiz/setup' });
    const id = findByUsername(getSharedDb(), 'wiz')!.id;
    expect(withAccount(id, () => setupDone(getDb()))).toEqual([]);
  });
  it('ignores a leftover bt_signup cookie: password account, no Discord link', async () => {
    const t = invite();
    await post({ invite: t, username: 'pwuser', password: GOOD, password2: GOOD }, discordJar());
    expect(findByUsername(getSharedDb(), 'pwuser')).toMatchObject({ discordId: null });
    expect(findByUsername(getSharedDb(), 'pwuser')!.passwordHash).toBeTruthy();
  });
  it('invite consumed only once under double submit', async () => {
    const t = invite();
    const [a, b] = await Promise.all([
      post({ invite: t, username: 'one', password: GOOD, password2: GOOD }),
      post({ invite: t, username: 'two', password: GOOD, password2: GOOD })
    ]);
    expect([a.result, b.result].filter((r) => /^\/users\/(one|two)\/setup$/.test((r as { location?: string }).location ?? ''))).toHaveLength(1);
    expect(sessions()).toBe(1);
  });
});

describe('modes and Discord signup', () => {
  it('password signup without an invite is refused', async () => {
    expect((await post({ username: 'newbie', password: GOOD, password2: GOOD })).result).toMatchObject({ location: '/login' });
  });
  it('open mode makes role user from Discord', async () => {
    setSetting(getSharedDb(), 'signup_mode', 'open');
    const jar = discordJar();
    const { result } = await post({ username: 'coolname' }, jar);
    expect(result).toMatchObject({ status: 303, location: '/users/coolname/setup' });
    expect(findByUsername(getSharedDb(), 'coolname')).toMatchObject({ role: 'user', discordId: 'd1', passwordHash: null });
    expect(jar.has('bt_signup')).toBe(false);
  });
  it('discord_server mode makes role user', async () => {
    setSetting(getSharedDb(), 'signup_mode', 'discord_server');
    await post({ username: 'coolname' }, discordJar());
    expect(findByUsername(getSharedDb(), 'coolname')!.role).toBe('user');
  });
  it('Discord signup with an invite consumes it and takes its role', async () => {
    const t = invite('admin');
    const { result } = await post({ username: 'coolname' }, discordJar(t));
    expect(result).toMatchObject({ status: 303 });
    expect(findByUsername(getSharedDb(), 'coolname')).toMatchObject({ role: 'admin', discordId: 'd1' });
    expect(consumeLink(getSharedDb(), t, 'invite')).toBe(false);
  });
  it('an already linked Discord id goes to login', async () => {
    setSetting(getSharedDb(), 'signup_mode', 'open');
    createAccount(getSharedDb(), { username: 'old', role: 'user', discordId: 'd1' });
    expect((await post({ username: 'coolname' }, discordJar())).result).toMatchObject({ location: '/login' });
  });
});
