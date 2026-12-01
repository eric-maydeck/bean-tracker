import { createHmac, timingSafeEqual } from 'node:crypto';

function mac(body: string): Buffer {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error('SESSION_SECRET environment variable is not set');
  return createHmac('sha256', secret).update(body).digest();
}

// `<base64url {p: payload, e: expiresAtMs}>.<hex hmac>`: for short-lived values (MFA step, Discord state).
export function signValue(payload: object, ttlMs: number): string {
  const body = Buffer.from(JSON.stringify({ p: payload, e: Date.now() + ttlMs })).toString('base64url');
  return `${body}.${mac(body).toString('hex')}`;
}

export function readSigned<T>(value: string | undefined): T | null {
  const [body, sig, ...rest] = value?.split('.') ?? [];
  if (!body || !sig || rest.length) return null;
  const actual = Buffer.from(sig, 'hex');
  const expected = mac(body);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const { p, e } = JSON.parse(Buffer.from(body, 'base64url').toString());
    return Date.now() < e ? (p as T) : null;
  } catch {
    return null;
  }
}
