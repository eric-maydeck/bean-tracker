import { describe, it, expect, vi } from 'vitest';
import { isActionFailure } from '@sveltejs/kit';

// Own in-memory DB for this file (getDb is a per-account connection).
import { hashPassword } from '#lib/server/auth.ts';
import { isTrusted, trustDevice } from '#lib/server/mfa.ts';
import { base32Encode, currentStep, encryptSecret, totpAt } from '#lib/server/totp.ts';
import { getSharedDb, setSetting } from '#lib/server/sharedDb.ts';
import { createAccount, findByUsername, getAccount, updateAccount } from '#lib/server/accounts.ts';
import { actions, load } from './+page.server';

const user2 = () => findByUsername(getSharedDb(), 'user2') ?? createAccount(getSharedDb(), { username: 'user2', role: 'owner' });
const event = (canEdit: boolean) =>
  ({ params: { username: "x" }, locals: { canEdit, account: canEdit ? user2() : null }, url: new URL('https://beans.example/users/x/account/security'), request: new Request('http://localhost/account', { method: 'POST', body: new FormData() }) }) as never;

describe('security guard', () => {
  it('redirects a signed-out visitor to sign in, and gives another account a 403', () => {
    expect(() => load(event(false))).toThrow(expect.objectContaining({ status: 303, location: '/login?redirectTo=%2Fusers%2Fx%2Faccount%2Fsecurity' }));
    const other = { params: { username: 'x' }, locals: { canEdit: false, account: user2() }, url: new URL('https://beans.example/users/x/account/security') } as never;
    expect(() => load(other)).toThrow(expect.objectContaining({ status: 403 }));
  });
});

function failure(result: unknown) {
  expect(isActionFailure(result)).toBe(true);
  return isActionFailure(result) ? { status: result.status, data: result.data } : null;
}

describe('account security block', () => {
  const shared = getSharedDb();
  const PW = 'Correct-Horse-Battery-7';
  let n = 0;
  const mkAccount = (role: 'owner' | 'admin' | 'user', o: { password?: boolean; discord?: boolean } = {}) =>
    createAccount(shared, {
      username: `sec${++n}`, role, discordId: o.discord ? `d${n}` : null, passwordHash: o.password ? hashPassword(PW) : null
    });
  const mkSession = (accountId: number, ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Firefox/120.0', createdAt = 1) =>
    Number(shared.prepare(
      `INSERT INTO sessions (token_hash, account_id, created_at, expires_at, last_seen_at, method, user_agent, needs_totp_setup) VALUES (?, ?, ?, ?, 1, 'password', ?, 0)`
    ).run(`h${Math.random()}`, accountId, createdAt, Date.now() + 1e6, ua).lastInsertRowid);
  const ev = (a: { id: number; role: string } | null, sessionId: number | null, fields: Record<string, string> = {}, search = '', edit = a !== null) => {
    const body = new FormData();
    for (const [k, v] of Object.entries(fields)) body.set(k, v);
    const deleted: string[] = [];
    return {
      params: { username: "x" },
      locals: { canEdit: edit, account: a, sessionId },
      url: new URL(`https://beans.example/users/x/account/security${search}`), request: new Request('http://localhost/account', { method: 'POST', body }),
      cookies: { get: () => 'tok', delete: (k: string) => deleted.push(k) }, getClientAddress: () => '1.2.3.4', deleted
    } as never;
  };
  const sessionCount = (id: number) => (shared.prepare(`SELECT COUNT(*) n FROM sessions WHERE account_id = ?`).get(id) as { n: number }).n;

  it('load: signed out redirects with the current path, another account gets 403, own account loads', async () => {
    const u = mkAccount('user', { password: true });
    expect(() => load(ev(null, null, {}, '?x=1', false))).toThrow(expect.objectContaining({ status: 303, location: '/login?redirectTo=' + encodeURIComponent('/users/x/account/security?x=1') }));
    expect(() => load(ev(u, mkSession(u.id), {}, '', false))).toThrow(expect.objectContaining({ status: 403 }));
    expect(await load(ev(u, mkSession(u.id)))).toMatchObject({ security: { username: u.username } });
  });

  it('devices list marks This device and links outcomes', async () => {
    const u = mkAccount('user', { discord: true });
    const a = mkSession(u.id), b = mkSession(u.id, 'Mozilla/5.0 (Windows NT 10.0) Chrome/120');
    const s = ((await load(ev(u, b, {}, '?discord=taken'))) as { security: { devices: { id: number; current: boolean; device: string }[]; discord: string | null } }).security;
    expect(s.devices.find((d) => d.id === b)).toMatchObject({ current: true, device: 'Chrome on Windows' });
    expect(s.devices.find((d) => d.id === a)!.current).toBe(false);
    expect(s.discord).toBe('taken');
  });

  it('signOutSession ignores other accounts\' sessions', async () => {
    const u = mkAccount('user'), other = mkAccount('user');
    const mine = mkSession(u.id), cur = mkSession(u.id), theirs = mkSession(other.id);
    await actions.signOutSession(ev(u, cur, { sessionId: String(theirs) }));
    expect(sessionCount(other.id)).toBe(1);
    await actions.signOutSession(ev(u, cur, { sessionId: String(mine) }));
    expect(sessionCount(u.id)).toBe(1);
  });

  it('unlink refused without a password; remove password refused without Discord', async () => {
    const d = mkAccount('user', { discord: true }), p = mkAccount('user', { password: true });
    const fresh = (a: { id: number }) => mkSession(a.id, undefined, Date.now() - 60_000);
    expect(await actions.unlinkDiscord(ev(d, fresh(d)))).toMatchObject({ status: 400 });
    expect(await actions.removePassword(ev(p, fresh(p)))).toMatchObject({ status: 400 });
    expect(getAccount(shared, d.id)!.discordId).not.toBeNull();
    expect(getAccount(shared, p.id)!.passwordHash).not.toBeNull();
    const both = mkAccount('user', { discord: true, password: true });
    await actions.removePassword(ev(both, fresh(both)));
    expect(getAccount(shared, both.id)!.passwordHash).toBeNull();
    expect(await actions.unlinkDiscord(ev(both, fresh(both)))).toMatchObject({ status: 400 });
  });

  it('removing a password or unlinking Discord needs a recent sign-in', async () => {
    const REAUTH = { status: 400, data: { sec: 'For your security, sign in again to do this.' } };
    const both = mkAccount('user', { discord: true, password: true });
    const old = mkSession(both.id);
    expect(await actions.removePassword(ev(both, old))).toMatchObject(REAUTH);
    expect(await actions.unlinkDiscord(ev(both, old))).toMatchObject(REAUTH);
    expect(getAccount(shared, both.id)).toMatchObject({ discordId: expect.any(String), passwordHash: expect.any(String) });
    const fresh = mkSession(both.id, undefined, Date.now() - 60_000);
    expect(await actions.unlinkDiscord(ev(both, fresh))).toMatchObject({ secDone: 'Discord unlinked' });
    updateAccount(shared, both.id, { discordId: 'd1' });
    expect(await actions.removePassword(ev(both, fresh))).toMatchObject({ secDone: 'Password removed' });
  });

  it('wrong current password refused; right one, 12+ chars typed twice, saves', async () => {
    const u = mkAccount('user', { password: true });
    const set = (f: Record<string, string>) => actions.setPassword(ev(u, null, f)) as Promise<{ status?: number }>;
    expect((await set({ current: 'nope', password: 'Quiet-Heron-Pours-7', confirm: 'Quiet-Heron-Pours-7' })).status).toBe(400);
    expect(await set({ current: PW, password: 'short', confirm: 'short' })).toMatchObject({ status: 400, data: { pwError: 'Use at least 12 characters' } });
    expect((await set({ current: PW, password: 'password1234', confirm: 'password1234' })).status).toBe(400);
    expect((await set({ current: PW, password: 'Quiet-Heron-Pours-7', confirm: 'different-long-one' })).status).toBe(400);
    const before = getAccount(shared, u.id)!.passwordHash;
    const trusted = trustDevice(shared, u.id);
    expect(isTrusted(shared, u.id, trusted)).toBe(true);
    expect((await set({ current: PW, password: 'Quiet-Heron-Pours-7', confirm: 'Quiet-Heron-Pours-7' })).status).toBeUndefined();
    expect(getAccount(shared, u.id)!.passwordHash).not.toBe(before);
    expect(isTrusted(shared, u.id, trusted)).toBe(false); // #157: a new password ends "trust this device"
    const none = mkAccount('user', { discord: true });
    const keep = mkSession(none.id, undefined, Date.now()); mkSession(none.id);
    shared.prepare(`UPDATE sessions SET needs_password_change = 1 WHERE id = ?`).run(keep);
    await actions.setPassword(ev(none, keep, { password: 'Quiet-Heron-Pours-7', confirm: 'Quiet-Heron-Pours-7' }));
    expect(shared.prepare(`SELECT needs_password_change n FROM sessions WHERE id = ?`).get(keep)).toEqual({ n: 0 });
    expect(sessionCount(none.id)).toBe(1); // other sessions ended, this one kept
    expect((shared.prepare(`SELECT id FROM sessions WHERE account_id = ?`).get(none.id) as { id: number }).id).toBe(keep);
    await actions.setPassword(ev(none, keep, { password: 'Quiet-Heron-Pours-7', confirm: 'Quiet-Heron-Pours-7' }));
    expect(getAccount(shared, none.id)!.passwordHash).not.toBeNull();
  });

  it('a passwordless account needs a recent sign-in to set a password', async () => {
    const none = mkAccount('user', { discord: true });
    const f = { password: 'Quiet-Heron-Pours-7', confirm: 'Quiet-Heron-Pours-7' };
    const old = mkSession(none.id);
    expect(await actions.setPassword(ev(none, old, f))).toMatchObject({ status: 400, data: { sec: 'For your security, sign in again to do this.' } });
    expect(getAccount(shared, none.id)!.passwordHash).toBeNull();
    const fresh = mkSession(none.id, undefined, Date.now() - 60_000);
    expect((await actions.setPassword(ev(none, fresh, f)) as { status?: number }).status).toBeUndefined();
    expect(getAccount(shared, none.id)!.passwordHash).not.toBeNull();
  });

  it('owner cannot turn off TOTP while a password is set', async () => {
    vi.stubEnv('TOTP_KEY', 'a'.repeat(64));
    const owner = mkAccount('owner', { password: true });
    updateAccount(shared, owner.id, { totpSecret: encryptSecret(base32Encode(Buffer.alloc(20, 7))) });
    const code = totpAt(Buffer.alloc(20, 7), currentStep() + 1);
    expect(await actions.turnOffTotp(ev(owner, null, { code }))).toMatchObject({ status: 400 });
    expect(getAccount(shared, owner.id)!.totpSecret).not.toBeNull();
    updateAccount(shared, owner.id, { passwordHash: null });
    expect(await actions.turnOffTotp(ev(owner, null, { code: '000000' }))).toMatchObject({ status: 400 });
    await actions.turnOffTotp(ev(owner, null, { code }));
    expect(getAccount(shared, owner.id)!.totpSecret).toBeNull();
  });

  it('signOutEverywhere ends this session too and clears trusted devices', async () => {
    const u = mkAccount('user');
    const cur = mkSession(u.id);
    mkSession(u.id);
    const t = trustDevice(shared, u.id);
    const e = ev(u, cur);
    expect(() => actions.signOutEverywhere(e)).toThrow(expect.objectContaining({ status: 303, location: '/login' }));
    expect(sessionCount(u.id)).toBe(0);
    expect(isTrusted(shared, u.id, t)).toBe(false);
    expect((e as unknown as { deleted: string[] }).deleted).toEqual(['bt_session']);
  });
});
