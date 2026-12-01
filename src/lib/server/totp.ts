import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(b: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const byte of b) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of s.toUpperCase().replace(/[\s=-]/g, '')) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error('Invalid base32');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function totpAt(secret: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', secret).update(counter).digest();
  const o = h[19] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, '0');
}

export const currentStep = (nowMs = Date.now()): number => Math.floor(nowMs / 30000);

/** The matching step within ±1 of now and above lastStep, else null. */
export function matchStep(secret: Buffer, code: string, lastStep: number | null, nowMs = Date.now()): number | null {
  const now = currentStep(nowMs);
  let hit: number | null = null;
  for (const step of [now - 1, now, now + 1]) {
    const a = Buffer.from(totpAt(secret, step));
    const b = Buffer.from(code);
    if (a.length === b.length && timingSafeEqual(a, b) && step > (lastStep ?? -1)) hit = step;
  }
  return hit;
}

export const otpauthUri = (username: string, secretB32: string): string =>
  `otpauth://totp/Bean%20Tracker:${encodeURIComponent(username)}?secret=${secretB32}&issuer=Bean%20Tracker`;

function key(): Buffer {
  const k = process.env.TOTP_KEY;
  if (!k) throw new Error('TOTP_KEY is not set');
  return Buffer.from(k, 'hex');
}

/** base64 of iv(12) + tag(16) + ciphertext */
export function encryptSecret(b32: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([c.update(b32, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}

export function decryptSecret(blob: string): string {
  const raw = Buffer.from(blob, 'base64');
  const d = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
}
