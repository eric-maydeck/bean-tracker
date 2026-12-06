import type { DatabaseSync } from 'node:sqlite';
import type { RequestEvent } from '@sveltejs/kit';
import { dev } from '$app/env';
import { getAccount, findByUsername, hashToken, newToken, type Account, type Role } from './accounts.ts';
import { REMEMBERED_SESSION_DURATION_MS, SESSION_COOKIE_NAME, SESSION_DURATION_MS, verifyPassword } from './auth.ts';
import { mustSetUpTotp } from './mfa.ts';
import { resolveClientIp } from './loginRateLimit.ts';
import { getSharedDb } from './sharedDb.ts';
import { logAudit } from './audit.ts';

export type SessionAccount = { id: number; username: string; displayName: string | null; role: Role };
export type SessionRow = {
  id: number; method: string; ip: string | null; location: string | null; device: string; createdAt: number; lastSeenAt: number;
};
type Method = 'password' | 'discord' | 'reset' | 'invite';

const TOUCH_MS = 60_000;
export const RECENT_AUTH_MS = 10 * 60_000;
export const cookieOpts = { path: '/', secure: !dev };

export function locationFrom(h: Headers): string | null {
  return ['cf-ipcity', 'cf-region', 'cf-ipcountry'].map((k) => h.get(k)).filter(Boolean).join(', ') || null;
}

export function deviceLabel(ua: string): string {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\/|FxiOS/.test(ua) ? 'Firefox' : /Chrome\/|CriOS/.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : null;
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux|CrOS/.test(ua) ? 'Linux' : null;
  return browser && os ? `${browser} on ${os}` : 'Unknown device';
}

/** Deletes the sessions matching `where` (a SQL condition on sessions: a literal only, values go in `args`); one that was viewing as someone logs its stop first. */
export function deleteSessions(db: DatabaseSync, where: string, args: (string | number)[], reason: 'signed_out' | 'expired' | 'disabled'): void {
  const views = db.prepare(`SELECT account_id, acting_as FROM sessions WHERE acting_as IS NOT NULL AND (${where})`).all(...args) as { account_id: number; acting_as: number }[];
  for (const v of views)
    logAudit(db, { actor: getAccount(db, v.account_id), account: getAccount(db, v.acting_as), action: 'view_as_stop', detail: { reason } });
  db.prepare(`DELETE FROM sessions WHERE ${where}`).run(...args);
}

export function startSession(event: RequestEvent, accountId: number, method: Method, remember: boolean, needsPasswordChange = false): void {
  const db = getSharedDb();
  const old = event.cookies.get(SESSION_COOKIE_NAME);
  const stamp = Date.now();
  deleteSessions(db, 'expires_at <= ?', [stamp], 'expired');
  db.prepare(`DELETE FROM trusted_devices WHERE expires_at <= ?`).run(stamp);
  if (old) deleteSessions(db, 'token_hash = ?', [hashToken(old)], 'signed_out');
  const { token, hash } = newToken();
  const ttl = remember ? REMEMBERED_SESSION_DURATION_MS : SESSION_DURATION_MS;
  const now = Date.now();
  db.prepare(
    `INSERT INTO sessions (token_hash, account_id, created_at, expires_at, last_seen_at, method, ip, location, user_agent, needs_totp_setup, needs_password_change) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    hash, accountId, now, now + ttl, now, method,
    resolveClientIp(event.request, event.getClientAddress), locationFrom(event.request.headers), event.request.headers.get('user-agent'),
    mustSetUpTotp(getAccount(db, accountId)!, method) ? 1 : 0,
    needsPasswordChange ? 1 : 0
  );
  db.prepare(`UPDATE accounts SET last_active_at = ? WHERE id = ?`).run(now, accountId);
  event.cookies.set(SESSION_COOKIE_NAME, token, { ...cookieOpts, httpOnly: true, sameSite: 'lax', maxAge: ttl / 1000 });
}

export function resolveSession(
  db: DatabaseSync, token: string, seen?: { ip: string; location: string | null }
): { account: SessionAccount; sessionId: number; needsTotpSetup: boolean; needsPasswordChange: boolean; actingAs: number | null } | null {
  const r = db.prepare(
    `SELECT s.id, s.needs_totp_setup, s.needs_password_change, s.acting_as, s.expires_at, s.last_seen_at, a.id AS aid, a.username, a.display_name, a.role, a.status
     FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ?`
  ).get(hashToken(token)) as
    | { id: number; needs_totp_setup: number; needs_password_change: number; acting_as: number | null; expires_at: number; last_seen_at: number; aid: number; username: string; display_name: string | null; role: Role; status: string }
    | undefined;
  if (!r) return null;
  const now = Date.now();
  if (r.expires_at <= now || r.status !== 'active') {
    try {
      deleteSessions(db, 'id = ?', [r.id], r.expires_at <= now ? 'expired' : 'disabled');
    } catch {
      // read-only or busy: the row is cleaned up on a later request
    }
    return null;
  }
  if (now - r.last_seen_at >= TOUCH_MS) {
    try {
      db.prepare(`UPDATE sessions SET last_seen_at = ?, ip = COALESCE(?, ip), location = COALESCE(?, location) WHERE id = ?`)
        .run(now, seen?.ip ?? null, seen?.location ?? null, r.id);
      db.prepare(`UPDATE accounts SET last_active_at = ? WHERE id = ?`).run(now, r.aid);
    } catch {
      // read-only or busy: the touch is best effort
    }
  }
  return { account: { id: r.aid, username: r.username, displayName: r.display_name, role: r.role }, sessionId: r.id, needsTotpSetup: !!r.needs_totp_setup, needsPasswordChange: !!r.needs_password_change, actingAs: r.acting_as };
}

/** True when this session was created within RECENT_AUTH_MS (a fresh sign-in). */
export function isRecentSignIn(db: DatabaseSync, sessionId: number | null): boolean {
  if (sessionId === null) return false;
  const r = db.prepare(`SELECT created_at FROM sessions WHERE id = ?`).get(sessionId) as { created_at: number } | undefined;
  return !!r && Date.now() - r.created_at <= RECENT_AUTH_MS;
}

/** A new token for the same session (a view-as start or stop): the cookie is reissued and the old token stops working. */
export function rotateSessionToken(event: Pick<RequestEvent, 'cookies'>, sessionId: number): void {
  const { token, hash } = newToken();
  const row = getSharedDb().prepare(`UPDATE sessions SET token_hash = ? WHERE id = ? RETURNING expires_at`).get(hash, sessionId) as { expires_at: number } | undefined;
  if (row) event.cookies.set(SESSION_COOKIE_NAME, token, { ...cookieOpts, httpOnly: true, sameSite: 'lax', maxAge: Math.max(1, Math.round((row.expires_at - Date.now()) / 1000)) });
}

export function endSession(event: RequestEvent): void {
  const token = event.cookies.get(SESSION_COOKIE_NAME);
  if (token) deleteSessions(getSharedDb(), 'token_hash = ?', [hashToken(token)], 'signed_out');
  event.cookies.delete(SESSION_COOKIE_NAME, cookieOpts);
}

export function signOutEverywhere(db: DatabaseSync, accountId: number): void {
  deleteSessions(db, 'account_id = ?', [accountId], 'signed_out');
}

export function listSessions(db: DatabaseSync, accountId: number): SessionRow[] {
  const rows = db.prepare(`SELECT * FROM sessions WHERE account_id = ? AND expires_at > ? ORDER BY last_seen_at DESC, id DESC`).all(accountId, Date.now()) as Record<string, string | number | null>[];
  return rows.map((r) => ({
    id: r.id as number, method: r.method as string, ip: r.ip as string | null, location: r.location as string | null,
    device: deviceLabel((r.user_agent as string | null) ?? ''), createdAt: r.created_at as number, lastSeenAt: r.last_seen_at as number
  }));
}

export function signOutSession(db: DatabaseSync, accountId: number, sessionId: number): boolean {
  const had = !!db.prepare(`SELECT 1 FROM sessions WHERE id = ? AND account_id = ?`).get(sessionId, accountId);
  if (had) deleteSessions(db, 'id = ? AND account_id = ?', [sessionId, accountId], 'signed_out');
  return had;
}

// Fixed hash so an unknown or disabled user costs the same scrypt as a real one.
const DUMMY_HASH = `${'0'.repeat(32)}:${'0'.repeat(128)}`;

export async function passwordSignIn(username: string, password: string): Promise<Account | null> {
  const a = findByUsername(getSharedDb(), username);
  const usable = a?.status === 'active' && a.passwordHash;
  const ok = await verifyPassword(password, usable ? a.passwordHash! : DUMMY_HASH);
  return usable && ok ? a : null;
}
