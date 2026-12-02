import type { DatabaseSync } from 'node:sqlite';
import type { RequestEvent } from '@sveltejs/kit';
import { dev } from '$app/env';
import { getAccount, findByUsername, hashToken, newToken, type Account, type Role } from './accounts.ts';
import { REMEMBERED_SESSION_DURATION_MS, SESSION_COOKIE_NAME, SESSION_DURATION_MS, verifyPassword } from './auth.ts';
import { mustSetUpTotp } from './mfa.ts';
import { resolveClientIp } from './loginRateLimit.ts';
import { getSharedDb } from './sharedDb.ts';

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

export function startSession(event: RequestEvent, accountId: number, method: Method, remember: boolean, needsPasswordChange = false): void {
  const db = getSharedDb();
  const old = event.cookies.get(SESSION_COOKIE_NAME);
  const stamp = Date.now();
  db.prepare(`DELETE FROM sessions WHERE expires_at <= ?`).run(stamp);
  db.prepare(`DELETE FROM trusted_devices WHERE expires_at <= ?`).run(stamp);
  if (old) db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(hashToken(old));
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
): { account: SessionAccount; sessionId: number; needsTotpSetup: boolean; needsPasswordChange: boolean } | null {
  const r = db.prepare(
    `SELECT s.id, s.needs_totp_setup, s.needs_password_change, s.expires_at, s.last_seen_at, a.id AS aid, a.username, a.display_name, a.role, a.status
     FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ?`
  ).get(hashToken(token)) as
    | { id: number; needs_totp_setup: number; needs_password_change: number; expires_at: number; last_seen_at: number; aid: number; username: string; display_name: string | null; role: Role; status: string }
    | undefined;
  if (!r) return null;
  const now = Date.now();
  if (r.expires_at <= now || r.status !== 'active') {
    try {
      db.prepare(`DELETE FROM sessions WHERE id = ?`).run(r.id);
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
  return { account: { id: r.aid, username: r.username, displayName: r.display_name, role: r.role }, sessionId: r.id, needsTotpSetup: !!r.needs_totp_setup, needsPasswordChange: !!r.needs_password_change };
}

/** True when this session was created within RECENT_AUTH_MS (a fresh sign-in). */
export function isRecentSignIn(db: DatabaseSync, sessionId: number | null): boolean {
  if (sessionId === null) return false;
  const r = db.prepare(`SELECT created_at FROM sessions WHERE id = ?`).get(sessionId) as { created_at: number } | undefined;
  return !!r && Date.now() - r.created_at <= RECENT_AUTH_MS;
}

export function endSession(event: RequestEvent): void {
  const token = event.cookies.get(SESSION_COOKIE_NAME);
  if (token) getSharedDb().prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(hashToken(token));
  event.cookies.delete(SESSION_COOKIE_NAME, cookieOpts);
}

export function signOutEverywhere(db: DatabaseSync, accountId: number): void {
  db.prepare(`DELETE FROM sessions WHERE account_id = ?`).run(accountId);
}

export function listSessions(db: DatabaseSync, accountId: number): SessionRow[] {
  const rows = db.prepare(`SELECT * FROM sessions WHERE account_id = ? AND expires_at > ? ORDER BY last_seen_at DESC, id DESC`).all(accountId, Date.now()) as Record<string, string | number | null>[];
  return rows.map((r) => ({
    id: r.id as number, method: r.method as string, ip: r.ip as string | null, location: r.location as string | null,
    device: deviceLabel((r.user_agent as string | null) ?? ''), createdAt: r.created_at as number, lastSeenAt: r.last_seen_at as number
  }));
}

export function signOutSession(db: DatabaseSync, accountId: number, sessionId: number): boolean {
  return Number(db.prepare(`DELETE FROM sessions WHERE id = ? AND account_id = ?`).run(sessionId, accountId).changes) > 0;
}

// Fixed hash so an unknown or disabled user costs the same scrypt as a real one.
const DUMMY_HASH = `${'0'.repeat(32)}:${'0'.repeat(128)}`;

export async function passwordSignIn(username: string, password: string): Promise<Account | null> {
  const a = findByUsername(getSharedDb(), username);
  const usable = a?.status === 'active' && a.passwordHash;
  const ok = await verifyPassword(password, usable ? a.passwordHash! : DUMMY_HASH);
  return usable && ok ? a : null;
}
