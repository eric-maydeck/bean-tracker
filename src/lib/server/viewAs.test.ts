import { describe, it, expect, beforeEach } from 'vitest';
import { getSharedDb, resetSharedDbForTests } from './sharedDb.ts';
import { createAccount, getAccount, hashToken, updateAccount } from './accounts.ts';
import { listAudit } from './audit.ts';
import { getDb, withAccount } from './db.ts';
import { dismissAlert, getActiveAlerts, markAlertRead } from './alerts.ts';
import { resolveSession, signOutEverywhere, signOutSession } from './sessions.ts';
import { resolveViewAs, startViewAs, stopViewAs } from './viewAs.ts';

let db: ReturnType<typeof getSharedDb>;
let owner: ReturnType<typeof createAccount>;
let admin: ReturnType<typeof createAccount>;
let sam: ReturnType<typeof createAccount>;
let sid: number;
const NOW = 1_000_000;
const acct = (a: { id: number }) => getAccount(db, a.id)!;
const acting = () => (db.prepare(`SELECT acting_as a FROM sessions WHERE id = ?`).get(sid) as { a: number | null }).a;
const stops = () => listAudit(db, {}).filter((e) => e.action === 'view_as_stop');

beforeEach(() => {
  resetSharedDbForTests();
  db = getSharedDb();
  owner = createAccount(db, { username: 'boss', role: 'owner' });
  admin = createAccount(db, { username: 'ada', role: 'admin' });
  sam = createAccount(db, { username: 'sam', role: 'user' });
  sid = Number(
    db.prepare(`INSERT INTO sessions (token_hash, account_id, created_at, expires_at, last_seen_at, method) VALUES (?, ?, 0, ?, ?, 'password')`)
      .run(hashToken('tok'), admin.id, Date.now() + 1e9, Date.now()).lastInsertRowid
  );
});

describe('startViewAs', () => {
  it('admin with help on: ok, session marked, start logged', () => {
    updateAccount(db, sam.id, { helpUntil: NOW + 1000 });
    expect(startViewAs(db, admin, acct(sam), sid, NOW)).toBe('ok');
    expect(acting()).toBe(sam.id);
    const [e] = listAudit(db, {});
    expect(e.action).toBe('view_as_start');
    expect(e.detail).toEqual({ help_off: false });
  });
  it('help off: help_off, nothing changes', () => {
    expect(startViewAs(db, admin, acct(sam), sid, NOW)).toBe('help_off');
    expect(acting()).toBeNull();
  });
  it('admin on admin or self is forbidden', () => {
    const other = createAccount(db, { username: 'bob', role: 'admin' });
    expect(startViewAs(db, admin, acct(other), sid, NOW)).toBe('forbidden');
    expect(startViewAs(db, admin, acct(admin), sid, NOW)).toBe('forbidden');
  });
  it('a disabled target is forbidden', () => {
    updateAccount(db, sam.id, { helpUntil: NOW + 1000, status: 'disabled' });
    expect(startViewAs(db, admin, acct(sam), sid, NOW)).toBe('forbidden');
  });
  it('owner on admin with help off: ok plus one alert in the admin account', () => {
    expect(startViewAs(db, owner, acct(admin), sid, NOW)).toBe('ok');
    expect(listAudit(db, {})[0].detail).toEqual({ help_off: true });
    const alerts = withAccount(admin.id, () => getActiveAlerts(getDb()));
    expect(alerts).toHaveLength(1);
    expect(alerts[0].message).toBe('boss viewed your account while help was off.');
  });
  it('a repeat view while that alert still shows refreshes it instead of adding another', () => {
    startViewAs(db, owner, acct(admin), sid, NOW);
    const first = withAccount(admin.id, () => getActiveAlerts(getDb()))[0];
    withAccount(admin.id, () => markAlertRead(getDb(), first.id));
    startViewAs(db, owner, acct(admin), sid, NOW + 1);
    const alerts = withAccount(admin.id, () => getActiveAlerts(getDb()));
    expect(alerts).toHaveLength(1);
    expect(alerts[0].read_at).toBeNull();
    withAccount(admin.id, () => dismissAlert(getDb(), alerts[0].id));
    startViewAs(db, owner, acct(admin), sid, NOW + 2);
    expect(withAccount(admin.id, () => getActiveAlerts(getDb()))).toHaveLength(1);
    expect(listAudit(db, {}).filter((e) => e.action === 'view_as_start')).toHaveLength(3);
  });
});

describe('resolveViewAs', () => {
  const real = () => ({ id: admin.id, username: 'ada', displayName: null, role: 'admin' as const });
  beforeEach(() => {
    updateAccount(db, sam.id, { helpUntil: NOW + 1000 });
    startViewAs(db, admin, acct(sam), sid, NOW);
  });
  it('returns the target while allowed', () => {
    expect(resolveViewAs(db, real(), sam.id, sid, NOW + 10)?.username).toBe('sam');
    expect(stops()).toHaveLength(0);
  });
  it('help ends: null once, one stop row at help_until', () => {
    expect(resolveViewAs(db, real(), sam.id, sid, NOW + 5000)).toBeNull();
    expect(resolveViewAs(db, real(), sam.id, sid, NOW + 6000)).toBeNull();
    expect(acting()).toBeNull();
    expect(stops()).toHaveLength(1);
    expect(stops()[0]).toMatchObject({ at: NOW + 1000, detail: { reason: 'help_ended' } });
  });
  it('disabled mid-way: stop with disabled', () => {
    updateAccount(db, sam.id, { status: 'disabled' });
    expect(resolveViewAs(db, real(), sam.id, sid, NOW + 10)).toBeNull();
    expect(stops()[0].detail).toEqual({ reason: 'disabled' });
  });
  it('no longer manageable (role changed): stop with not_allowed', () => {
    updateAccount(db, sam.id, { role: 'admin' });
    expect(resolveViewAs(db, real(), sam.id, sid, NOW + 10)).toBeNull();
    expect(stops()[0].detail).toEqual({ reason: 'not_allowed' });
  });
  it('deleted: stop with deleted', () => {
    updateAccount(db, sam.id, { status: 'disabled', deletedAt: NOW + 5 });
    resolveViewAs(db, real(), sam.id, sid, NOW + 10);
    expect(stops()[0].detail).toEqual({ reason: 'deleted' });
  });
});

describe('stopViewAs and sessions', () => {
  beforeEach(() => {
    updateAccount(db, sam.id, { helpUntil: NOW + 1000 });
    startViewAs(db, admin, acct(sam), sid, NOW);
  });
  it('stop clears and logs stopped', () => {
    stopViewAs(db, admin, sid, NOW);
    expect(acting()).toBeNull();
    expect(stops()[0].detail).toEqual({ reason: 'stopped' });
  });
  it('resolveSession returns actingAs; sign-out deletes the session and logs the stop', () => {
    expect(resolveSession(db, 'tok')?.actingAs).toBe(sam.id);
    expect(signOutSession(db, admin.id, sid)).toBe(true);
    expect(resolveSession(db, 'tok')).toBeNull();
    expect(stops()).toHaveLength(1);
    expect(stops()[0]).toMatchObject({ actorId: admin.id, accountId: sam.id, detail: { reason: 'signed_out' } });
  });
  it('sign out everywhere logs a signed_out stop', () => {
    signOutEverywhere(db, admin.id);
    expect(stops().map((e) => e.detail)).toEqual([{ reason: 'signed_out' }]);
  });
  it('an expired session logs an expired stop when it is swept', () => {
    db.prepare(`UPDATE sessions SET expires_at = 1 WHERE id = ?`).run(sid);
    expect(resolveSession(db, 'tok')).toBeNull();
    expect(stops().map((e) => e.detail)).toEqual([{ reason: 'expired' }]);
  });
});
