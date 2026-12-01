import { scrypt, scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { error } from '@sveltejs/kit';

const SCRYPT_KEYLEN = 64;
const scryptAsync = promisify(scrypt) as (pw: string, salt: string, keylen: number) => Promise<Buffer>;

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
  return `${salt}:${hash}`;
}

// Async so a login attempt runs scrypt on the libuv pool instead of blocking the event loop.
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const [salt, hashHex] = storedHash.split(':');
  if (!salt || !hashHex) return false;
  const stored = Buffer.from(hashHex, 'hex');
  const candidate = await scryptAsync(password, salt, SCRYPT_KEYLEN);
  if (candidate.length !== stored.length) return false;
  return timingSafeEqual(candidate, stored);
}

export const SESSION_COOKIE_NAME = 'bt_session';
export const SESSION_DURATION_MS = 24 * 60 * 60 * 1000;
export const REMEMBERED_SESSION_DURATION_MS = 30 * 24 * 60 * 60 * 1000;

export function requireOwner(locals: Pick<App.Locals, 'canEdit'>): void {
  if (!locals.canEdit) {
    error(401, 'Unauthorized');
  }
}

// Where to go after signing in: a same-site path only (never an open redirect),
// resolved the way a browser would so `//host` and `/\host` count as off-site.
export function safeRedirectTarget(target: string | null | undefined, fallback: string): string {
  if (target?.startsWith('/')) {
    try {
      const url = new URL(target, 'http://self');
      if (url.origin === 'http://self' && url.pathname !== '/login' && !url.pathname.startsWith('//')) { // /.//evil.com keeps its // path
        return url.pathname + url.search + url.hash;
      }
    } catch {
      // unparseable: fall through
    }
  }
  return fallback;
}
