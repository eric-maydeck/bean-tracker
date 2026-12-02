import type { DatabaseSync } from 'node:sqlite';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { accountDir } from './db';
import { getAccount } from './accounts';
import { getSharedDb } from './sharedDb';
import { createAlert } from './alerts';
import { getUserKv, setUserKv } from './userKv';

const MB = 1024 * 1024;
const TTL_MS = 60_000;
const cache = new Map<number, { at: number; bytes: number }>(); // per-account

function dirBytes(dir: string): number {
  let total = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) total += dirBytes(p);
    else if (e.isFile()) total += statSync(p).size;
  }
  return total;
}

/** Bytes under the account's folder (db plus images), cached 60 s. Checked only on import/upload/fetch paths, not every request. */
export function accountSizeBytes(id: number): number {
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.bytes;
  const dir = accountDir(id);
  const bytes = existsSync(dir) ? dirBytes(dir) : 0;
  cache.set(id, { at: Date.now(), bytes });
  return bytes;
}

export const forgetSize = (id: number): void => void cache.delete(id);

export class OverLimitError extends Error {
  constructor(limitMb: number) {
    super(`This account is over its ${limitMb} MB limit. Ask an admin to raise it.`);
  }
}

const limitMb = (id: number): number => getAccount(getSharedDb(), id)?.sizeLimitMb ?? 250;

export function assertUnderLimit(id: number): void {
  const mb = limitMb(id);
  if (accountSizeBytes(id) >= mb * MB) throw new OverLimitError(mb);
}

/** At 90% of the limit: one alert per crossing (flag in user_kv, cleared when size drops back under). */
export function checkSizeAlert(db: DatabaseSync, id: number): void {
  const mb = limitMb(id);
  const pct = (accountSizeBytes(id) / (mb * MB)) * 100;
  const flagged = getUserKv(db, 'admin', 'size_alert') === true;
  if (pct >= 90 && !flagged) {
    createAlert(db, { source: 'size', message: `Your account is at ${Math.floor(pct)}% of its ${mb} MB limit.`, severity: 'warning' });
    setUserKv(db, 'admin', 'size_alert', true);
  } else if (pct < 90 && flagged) setUserKv(db, 'admin', 'size_alert', false);
}
