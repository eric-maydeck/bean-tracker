import { createHash } from 'node:crypto';

// The uuid a bean created for this coffee carries (the BQ patch writes it), so
// an import can tell two identical bags apart. sha1, version 5 and RFC variant bits.
// Ids are used again after a delete, so the first one may belong to a gone coffee's bean; `createdAt` gives the second.
export function coffeeBeanUuid(coffeeId: number, createdAt?: string): string {
  const key = createdAt === undefined ? `${coffeeId}` : `${coffeeId}:${createdAt}`;
  const b = createHash('sha1').update(`bean-tracker-coffee:${key}`).digest().subarray(0, 16);
  b[6] = (b[6] & 0x0f) | 0x50;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Whether a bean BQ made at `unix` seconds can be this coffee's: not older than the coffee. Unknown times: no. */
export const madeSince = (unix: unknown, createdAt: string): boolean =>
  typeof unix === 'number' && unix >= Math.floor(Date.parse(createdAt) / 1000);
