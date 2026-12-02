import type { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { hashToken, newToken, updateAccount, type Account } from './accounts.ts';
import { canManage } from './adminRules.ts';
import { base32Decode, base32Encode, decryptSecret, encryptSecret, matchStep } from './totp.ts';

const TRUST_MS = 30 * 24 * 3600 * 1000;

// Preview-only: scripts/preview.sh sets PREVIEW_SKIP_MFA=<username> so review rounds sign in without a code (--mfa keeps it).
// import.meta.env.DEV is false in a production build, so this can never apply on the deployed site.
export const previewSkip = (a: Account): boolean => import.meta.env.DEV && !!process.env.PREVIEW_SKIP_MFA && process.env.PREVIEW_SKIP_MFA === a.username;

/** The one place that decides whether sign-in asks for a code. */
export const needsCode = (a: Account): boolean => !!a.totpSecret && !previewSkip(a);

// Discord sign-in skips the forced setup on purpose: the spec requires owner and admins to have Discord linked or TOTP on, and trusts Discord's own sign-in.
export const mustSetUpTotp = (a: Account, method: 'password' | 'discord' | 'reset' | 'invite'): boolean =>
  a.role !== 'user' && !a.totpSecret && method !== 'discord' && !previewSkip(a);

export const canTurnOffTotp = (a: Account): boolean => a.role === 'user' || a.passwordHash === null;

const normalize = (code: string) => code.replace(/[\s-]/g, '').toLowerCase();

export function verifyCode(db: DatabaseSync, account: Account, code: string): boolean {
  const c = normalize(code);
  if (/^\d{6}$/.test(c) && account.totpSecret) {
    const step = matchStep(base32Decode(decryptSecret(account.totpSecret)), c, account.totpLastStep);
    if (step === null) return false;
    const r = db
      .prepare(`UPDATE accounts SET totp_last_step = ? WHERE id = ? AND (totp_last_step IS NULL OR totp_last_step < ?)`)
      .run(step, account.id, step);
    return Number(r.changes) === 1;
  }
  const r = db
    .prepare(`UPDATE recovery_codes SET used_at = ? WHERE account_id = ? AND code_hash = ? AND used_at IS NULL`)
    .run(Date.now(), account.id, hashToken(c));
  return Number(r.changes) === 1;
}

export function enableTotp(db: DatabaseSync, accountId: number, secretB32: string, code: string): string[] | null {
  const step = matchStep(base32Decode(secretB32), normalize(code), null);
  if (step === null) return null;
  // 12 base32 chars (60 bits) per code, shown as xxxx-xxxx-xxxx
  const codes = Array.from({ length: 10 }, () => base32Encode(randomBytes(8)).slice(0, 12).toLowerCase());
  db.exec('BEGIN');
  try {
    updateAccount(db, accountId, { totpSecret: encryptSecret(secretB32), totpLastStep: step });
    db.prepare(`DELETE FROM recovery_codes WHERE account_id = ?`).run(accountId);
    const ins = db.prepare(`INSERT INTO recovery_codes (account_id, code_hash) VALUES (?, ?)`);
    for (const c of codes) ins.run(accountId, hashToken(c));
    clearTrustedDevices(db, accountId);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return codes.map((c) => c.match(/.{4}/g)!.join('-'));
}

export function disableTotp(db: DatabaseSync, accountId: number): void {
  updateAccount(db, accountId, { totpSecret: null, totpLastStep: null });
  db.prepare(`DELETE FROM recovery_codes WHERE account_id = ?`).run(accountId);
  clearTrustedDevices(db, accountId);
}

export function trustDevice(db: DatabaseSync, accountId: number): string {
  const { token, hash } = newToken();
  const now = Date.now();
  db.prepare(`INSERT INTO trusted_devices (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)`).run(
    hash, accountId, now, now + TRUST_MS
  );
  return token;
}

export function isTrusted(db: DatabaseSync, accountId: number, token: string | undefined): boolean {
  if (!token) return false;
  return !!db
    .prepare(`SELECT 1 FROM trusted_devices WHERE token_hash = ? AND account_id = ? AND expires_at > ?`)
    .get(hashToken(token), accountId, Date.now());
}

export function clearTrustedDevices(db: DatabaseSync, accountId: number): void {
  db.prepare(`DELETE FROM trusted_devices WHERE account_id = ?`).run(accountId);
}

export function adminTurnOffMfa(db: DatabaseSync, actor: Account, target: Account): 'ok' | 'forbidden' {
  if (!canManage(actor, target)) return 'forbidden';
  disableTotp(db, target.id);
  return 'ok';
}
