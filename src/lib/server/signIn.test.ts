import { describe, it, expect, vi, beforeEach } from 'vitest';

process.env.SESSION_SECRET = 's'.repeat(32);

import { getSharedDb, resetSharedDbForTests } from './sharedDb.ts';
import { createAccount, getAccount, type Role } from './accounts.ts';
import { hashPassword } from './auth.ts';
import { _resetForTests } from './loginRateLimit.ts';
import { enableTotp, trustDevice } from './mfa.ts';
import { signValue } from './signedCookie.ts';
import { base32Decode, base32Encode, currentStep, totpAt } from './totp.ts';
import { actions as loginActions } from '../../routes/login/+page.server';
import { actions as mfaActions, load as mfaLoad } from '../../routes/login/mfa/+page.server';
import { actions as setupActions, load as setupLoad } from '../../routes/users/[username]/account/security/totp/+page.server';
import { handle } from '../../hooks.server';

const raw = Buffer.from('12345678901234567890');
const b32 = base32Encode(raw);

beforeEach(() => {
  vi.stubEnv('TOTP_KEY', 'a'.repeat(64));
  resetSharedDbForTests();
  _resetForTests();
});

const mk = (username: string, role: Role = 'user', totp = false) => {
  const a = createAccount(getSharedDb(), { username, role, passwordHash: hashPassword('velvet-ostrich-quarry-tundra-9') });
  if (totp) enableTotp(getSharedDb(), a.id, b32, totpAt(raw, currentStep()));
  return getAccount(getSharedDb(), a.id)!;
};
const ev = (jar: Map<string, string>, fields: Record<string, string> = {}, locals: object = {}) => {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  const cookies = { get: (k: string) => jar.get(k), set: (k: string, v: string) => void jar.set(k, v), delete: (k: string) => void jar.delete(k) };
  return { request: new Request('http://x/', { method: 'POST', body }), cookies, getClientAddress: () => '5.5.5.5', locals } as never;
};
const run = async (f: () => unknown) => {
  try {
    return await f();
  } catch (e) {
    return e;
  }
};
const pending = (id: number) => signValue({ accountId: id, method: 'password', remember: false, redirectTo: '/stats' }, 60_000);
// a code later than the one enableTotp consumed
const nextCode = () => totpAt(raw, currentStep() + 1);

describe('mfa step', () => {
  it('password sign-in with TOTP goes to /login/mfa without a session', async () => {
    mk('sam', 'user', true);
    const jar = new Map();
    const r = await run(() => loginActions.login(ev(jar, { username: 'sam', password: 'velvet-ostrich-quarry-tundra-9', redirectTo: '/stats' })));
    expect(r).toMatchObject({ status: 303, location: '/login/mfa' });
    expect(jar.get('bt_mfa')).toBeTruthy();
    expect(jar.get('bt_session')).toBeUndefined();
  });

  it('right code starts the session; "trust this device" sets bt_trusted', async () => {
    const a = mk('sam', 'user', true);
    const jar = new Map([['bt_mfa', pending(a.id)]]);
    const r = await run(() => mfaActions.default(ev(jar, { code: nextCode(), trust: 'on' })));
    expect(r).toMatchObject({ status: 303, location: '/stats' });
    expect(jar.get('bt_session')).toBeTruthy();
    expect(jar.get('bt_trusted')).toBeTruthy();
    expect(jar.has('bt_mfa')).toBe(false);
  });

  it('a wrong code is a 400 and starts nothing', async () => {
    const a = mk('sam', 'user', true);
    const jar = new Map([['bt_mfa', pending(a.id)]]);
    expect(await run(() => mfaActions.default(ev(jar, { code: '000000' })))).toMatchObject({ status: 400 });
    expect(jar.has('bt_session')).toBe(false);
  });

  it('trusted device skips the step for the same account only', async () => {
    const a = mk('sam', 'user', true);
    mk('bob', 'user', true);
    const jar = new Map([['bt_trusted', trustDevice(getSharedDb(), a.id)]]);
    expect(await run(() => loginActions.login(ev(jar, { username: 'sam', password: 'velvet-ostrich-quarry-tundra-9' })))).toMatchObject({ location: '/users/sam/coffees' });
    expect(jar.get('bt_session')).toBeTruthy();
    jar.delete('bt_session');
    expect(await run(() => loginActions.login(ev(jar, { username: 'bob', password: 'velvet-ostrich-quarry-tundra-9' })))).toMatchObject({ location: '/login/mfa' });
  });

  it('expired bt_mfa goes back to /login', async () => {
    const a = mk('sam', 'user', true);
    const jar = new Map([['bt_mfa', signValue({ accountId: a.id, method: 'password', remember: false, redirectTo: '' }, -1)]]);
    expect(await run(() => mfaLoad(ev(jar)))).toMatchObject({ status: 303, location: '/login' });
    expect(await run(() => mfaActions.default(ev(jar, { code: nextCode() })))).toMatchObject({ location: '/login' });
  });

  it('code step is rate limited', async () => {
    const a = mk('sam', 'user', true);
    const jar = new Map([['bt_mfa', pending(a.id)]]);
    for (let i = 0; i < 5; i++) await run(() => mfaActions.default(ev(jar, { code: '000000' })));
    expect(await run(() => mfaActions.default(ev(jar, { code: nextCode() })))).toMatchObject({ status: 429 });
  });
});

describe('forced setup', () => {
  // Sign an owner without TOTP in through the real flow, then send one request through the hook.
  const fenced = async (path: string, method = 'GET') => {
    mk('owner1', 'owner');
    const jar = new Map<string, string>();
    await run(() => loginActions.login(ev(jar, { username: 'owner1', password: 'velvet-ostrich-quarry-tundra-9' })));
    const url = new URL(path, 'http://localhost');
    const request = new Request(url, method === 'POST' ? { method, body: new FormData(), headers: { origin: 'http://localhost' } } : { method });
    return handle({
      event: { request, url, cookies: { get: (k: string) => jar.get(k) }, locals: {}, getClientAddress: () => '1.1.1.1' },
      resolve: async () => new Response('ok')
    } as never);
  };

  it('owner without TOTP signs in to the setup page', async () => {
    mk('owner1', 'owner');
    expect(await run(() => loginActions.login(ev(new Map(), { username: 'owner1', password: 'velvet-ostrich-quarry-tundra-9' })))).toMatchObject({ location: '/users/owner1/account/security/totp?next=%2Fusers%2Fowner1%2Fcoffees' });
  });

  it('the setup redirect carries the original target', async () => {
    mk('owner1', 'owner');
    const e = ev(new Map(), { username: 'owner1', password: 'velvet-ostrich-quarry-tundra-9', redirectTo: '/stats?tab=gear' });
    expect(await run(() => loginActions.login(e))).toMatchObject({ location: '/users/owner1/account/security/totp?next=%2Fstats%3Ftab%3Dgear' });
  });

  it('fence lets the setup page through with ?next=', async () => {
    expect((await fenced('/users/owner1/account/security/totp?next=%2Fcoffees')).status).toBe(200);
  });

  it('owner without TOTP is fenced to setup', async () => {
    const r = await fenced('/coffees');
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe('/users/owner1/account/security/totp');
  });

  it('fence: api and data endpoints stay closed; setup page, its data, logout action and _app pass', async () => {
    for (const [path, method, status] of [
      ['/api/me', 'GET', 403], ['/api/x.json', 'GET', 403], ['/coffees/__data.json', 'GET', 303], ['/login?/login', 'POST', 403], ['/logout', 'POST', 403],
      ['/users/owner1/account/security/totp', 'GET', 200], ['/users/owner1/account/security/totp/__data.json', 'GET', 200], ['/account/security/totp', 'GET', 303], ['/login?/logout', 'POST', 200], ['/_app/immutable/x.js', 'GET', 200]
    ] as const) {
      resetSharedDbForTests();
      expect((await fenced(path, method)).status, `${method} ${path}`).toBe(status);
    }
  });

  it('setup page: wrong code refuses; right code shows 10 recovery codes and clears the flag', async () => {
    const a = mk('owner1', 'owner');
    const jar = new Map<string, string>();
    await run(() => loginActions.login(ev(jar, { username: 'owner1', password: 'velvet-ostrich-quarry-tundra-9' })));
    const locals = { account: a, needsTotpSetup: true, canEdit: true };
    const call = (fields: Record<string, string>) => ({ ...(ev(jar, fields) as object), params: { username: "x" }, locals, url: new URL('http://localhost/account/security/totp') }) as never;
    const loaded = (await setupLoad(call({}))) as { secret: string };
    expect(loaded.secret).toMatch(/^[A-Z2-7]+$/);
    expect(await run(() => setupActions.default(call({ code: '000000' })))).toMatchObject({ status: 400 });
    const code = totpAt(base32Decode(loaded.secret), currentStep());
    const ok = (await setupActions.default(call({ code }))) as { codes: string[] };
    expect(ok.codes).toHaveLength(10);
    expect(getSharedDb().prepare(`SELECT needs_totp_setup n FROM sessions`).get()).toEqual({ n: 0 });
    expect(getAccount(getSharedDb(), a.id)!.totpSecret).toBeTruthy();
  });
});
