import type { DatabaseSync } from 'node:sqlite';
import { safeFetch } from './productFetch';

// Click-time dead-link check for the coffee page's /go route. Only 404 and 410 mean dead -> the roaster
// site; 401/403/429 (bot protection), other 4xx, 5xx, timeout or a network error -> the link anyway.
// safeFetch is a guarded GET (no HEAD, 2 MB cap, redirects followed, private addresses refused);
// ponytail: no HEAD, add if bodies hurt. Verdicts are cached in memory per URL for 10 minutes.
export const GO_TIMEOUT_MS = 4000;
const TTL_MS = 10 * 60_000;
const cache = new Map<string, { dead: boolean; at: number }>();

export function clearGoCache(): void {
  cache.clear();
}

export async function checkStatus(url: string): Promise<number> {
  return (await safeFetch(url, AbortSignal.timeout(GO_TIMEOUT_MS))).status;
}

// #242 allowlist: hosts the owner lists as roaster websites (shared.db), compared without a leading "www.".
const bareHost = (u: string): string | null => {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
};
export function ownerTrustsHost(db: DatabaseSync, url: string): boolean {
  const host = bareHost(url);
  if (!host) return false;
  const rows = db.prepare(`SELECT url FROM shared.roaster_websites`).all() as { url: string }[];
  return rows.some((r) => bareHost(r.url) === host);
}

/** A stored link the "You're leaving" dialog must gate: on a non-owner account, to a host the owner doesn't list. Else null. */
export function leavingLink(db: DatabaseSync, ownerPage: boolean, url: string | null | undefined): { href: string; host: string } | null {
  if (ownerPage || !url || !/^https?:\/\//i.test(url) || ownerTrustsHost(db, url)) return null;
  return { href: url, host: new URL(url).host };
}

export async function goTarget(
  url: string,
  site: string | null,
  check: (url: string) => Promise<number> = checkStatus
): Promise<string> {
  if (!site || url === site) return url;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.dead ? site : url;
  let dead = false;
  try {
    const status = await check(url);
    dead = status === 404 || status === 410;
  } catch {
    return url; // timeouts and network errors aren't cached: the next click tries again
  }
  cache.set(url, { dead, at: Date.now() });
  return dead ? site : url;
}
