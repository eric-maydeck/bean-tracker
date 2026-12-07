// Trustworthy only when the app is reachable solely through a proxy that sets
// cf-connecting-ip (no direct host port). Falls back to the direct socket
// address for local dev (`npm run dev`), where there is no proxy hop, and for
// the (theoretical) case of an empty/whitespace-only header value.
export function resolveClientIp(request: Request, getClientAddress: () => string): string {
  const header = request.headers.get('cf-connecting-ip');
  if (header && header.trim() !== '') return header.trim();
  return getClientAddress();
}

// Failures lock the attempted account after ACCOUNT_MAX and the source IP after IP_MAX
// (the IP cap catches one source spraying many accounts). Each scope (password, code,
// upload) has its own keys, so a burst on one never locks another.
// ponytail: anyone can lock a known username out for 15 min with 5 wrong tries, and repeat it.
// Upgrade: let the account lock skip IPs with a recent success for that account.
const ACCOUNT_MAX = 5;
const IP_MAX = 20;
const LOCKOUT_MS = 15 * 60 * 1000;
// A burst of failures only counts toward a lockout if they land within this
// window of the first one; an isolated failure long after a prior burst
// shouldn't carry that burst's count into a fresh one.
const FAILURE_WINDOW_MS = 15 * 60 * 1000;

interface AttemptRecord {
  failures: number;
  max: number;
  lockedUntil: number | null;
  firstFailureAt: number;
}

const attempts = new Map<string, AttemptRecord>();

export function isLockedOut(key: string): boolean {
  const record = attempts.get(key);
  if (!record?.lockedUntil) return false;
  if (Date.now() >= record.lockedUntil) {
    attempts.delete(key);
    return false;
  }
  return true;
}

// ponytail: O(n) sweep over every tracked key on each failed attempt. Fine
// at this app's scale; switch to a scheduled sweep or an LRU cap if this
// map's cardinality ever grows large.
function pruneExpired(now: number): void {
  for (const [key, record] of attempts) {
    const lockoutExpired = record.lockedUntil !== null && now >= record.lockedUntil;
    const windowElapsed = record.lockedUntil === null && now - record.firstFailureAt > FAILURE_WINDOW_MS;
    if (lockoutExpired || windowElapsed) attempts.delete(key);
  }
}

export function recordFailedAttempt(key: string, max = ACCOUNT_MAX): void {
  const now = Date.now();
  pruneExpired(now);
  const record = attempts.get(key) ?? { failures: 0, max, lockedUntil: null, firstFailureAt: now };
  record.failures += 1;
  if (record.failures >= record.max) record.lockedUntil = now + LOCKOUT_MS;
  attempts.set(key, record);
}

// Undo one pre-counted failure (the attempt succeeded); the key's other failures stay.
function rollBack(key: string): void {
  const record = attempts.get(key);
  if (!record) return;
  record.failures -= 1;
  if (record.failures < record.max) record.lockedUntil = null;
  if (record.failures <= 0) attempts.delete(key);
}

export type LoginAttemptResult = { ok: true } | { ok: false; reason: 'locked' | 'invalid' };

// scrypt runs on the libuv pool; more than this many at once would starve everything else.
// Checks past that wait their turn in arrival order instead of being refused, and one IP
// may only have MAX_PENDING_PER_IP checks running or waiting per scope, so it can't fill the line.
// A check that waits longer than QUEUE_TIMEOUT_MS gives up (answered as locked, not counted).
// ponytail: no cap on the queue's total length; a many-IP flood makes real users wait up to
// the timeout. Add a global MAX_WAITING (refuse at once) if that shows up.
const MAX_IN_FLIGHT = 4;
const MAX_PENDING_PER_IP = 4;
const QUEUE_TIMEOUT_MS = 10_000;
let inFlight = 0;
const waiting: (() => void)[] = [];
const pendingByIp = new Map<string, number>();

/** True once a slot is held; false if the wait timed out. */
function acquireSlot(): Promise<boolean> {
  if (inFlight < MAX_IN_FLIGHT) {
    inFlight++;
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const take = () => {
      clearTimeout(timer);
      resolve(true); // releaseSlot() handed its slot over
    };
    const timer = setTimeout(() => {
      const i = waiting.indexOf(take);
      if (i >= 0) waiting.splice(i, 1);
      resolve(false);
    }, QUEUE_TIMEOUT_MS);
    waiting.push(take);
  });
}

function releaseSlot(): void {
  const next = waiting.shift();
  if (next) next();
  else inFlight--;
}

// The one place a password or code check is rate-limited. The attempt is counted as a failure
// on the IP key (and the account key, when there is one) BEFORE the await, so a parallel burst
// cannot all pass the lock check. On success the account's failures clear and only this
// attempt's IP reservation rolls back: the IP's failures against other accounts stay.
// An IP already at MAX_PENDING_PER_IP is refused as locked without hashing.
export async function guardedCheck(
  scope: string,
  ip: string,
  account: string | null,
  check: () => Promise<boolean>
): Promise<LoginAttemptResult> {
  const ipKey = `${scope}:ip:${ip}`;
  const accountKey = account === null ? null : `${scope}:account:${account.trim().toLowerCase()}`;
  const pending = pendingByIp.get(ipKey) ?? 0;
  if (isLockedOut(ipKey) || (accountKey && isLockedOut(accountKey)) || pending >= MAX_PENDING_PER_IP) {
    return { ok: false, reason: 'locked' };
  }
  recordFailedAttempt(ipKey, IP_MAX);
  if (accountKey) recordFailedAttempt(accountKey, ACCOUNT_MAX);
  pendingByIp.set(ipKey, pending + 1);
  let ok = false;
  try {
    if (!(await acquireSlot())) {
      rollBack(ipKey);
      if (accountKey) rollBack(accountKey);
      return { ok: false, reason: 'locked' };
    }
    try {
      ok = await check();
    } finally {
      releaseSlot();
    }
  } finally {
    const left = pendingByIp.get(ipKey)! - 1;
    if (left > 0) pendingByIp.set(ipKey, left);
    else pendingByIp.delete(ipKey);
  }
  if (!ok) return { ok: false, reason: 'invalid' };
  rollBack(ipKey);
  if (accountKey) attempts.delete(accountKey);
  return { ok: true };
}

// A sign-in style check: 'password' for anything checking an account's password (keyed by
// username), 'code' for two-step codes (keyed by account id).
export async function attemptLogin(
  scope: 'password' | 'code',
  ip: string,
  account: string,
  check: () => Promise<boolean>
): Promise<{ ok: true } | { ok: false; reason: 'locked' | 'bad' }> {
  const r = await guardedCheck(scope, ip, account, check);
  return r.ok ? r : { ok: false, reason: r.reason === 'locked' ? 'locked' : 'bad' };
}

// Test-only: clears all rate-limit state so cases in loginRateLimit.test.ts
// don't bleed into each other via this shared module-level Map.
export function _resetForTests(): void {
  attempts.clear();
  inFlight = 0;
  waiting.length = 0;
  pendingByIp.clear();
}
