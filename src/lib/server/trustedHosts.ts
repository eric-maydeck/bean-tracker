import type { DatabaseSync } from 'node:sqlite';

// The jump-link allowlist (#242): a coffee's product or credit link to one of these hosts goes straight out on any account;
// any other host on a non-owner account opens "You're leaving" first. Admins manage it on /admin (#156).
// Lives in shared.db: pass getSharedDb(). Account DBs read it as shared.trusted_hosts.
export type TrustedHost = { host: string; addedAt: string };
export class InvalidTrustedHostError extends Error {}

/** Bare host of a URL or host: lowercase, no leading "www.". Null when it isn't one. */
export function bareHost(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) return null;
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

export function listTrustedHosts(db: DatabaseSync): TrustedHost[] {
  return db.prepare(`SELECT host, added_at AS addedAt FROM trusted_hosts ORDER BY host`).all() as TrustedHost[];
}

/** Stores the bare host (adding one twice is a no-op) and returns it; throws InvalidTrustedHostError on anything else. */
export function addTrustedHost(db: DatabaseSync, input: string): string {
  const host = bareHost(input);
  if (!host) throw new InvalidTrustedHostError(`Not a web address: ${input.trim() || '(empty)'}`);
  db.prepare(`INSERT OR IGNORE INTO trusted_hosts (host, added_at) VALUES (?, ?)`).run(host, new Date().toISOString());
  return host;
}

export function removeTrustedHost(db: DatabaseSync, host: string): void {
  db.prepare(`DELETE FROM trusted_hosts WHERE host = ?`).run(bareHost(host) ?? host);
}

// Image CDNs roaster shops serve their photos from (credit links can point at the image itself). Exact hosts only: a
// wildcard like *.cloudfront.net would trust anyone's content. Shopify and Wix lead the image hosts in the real data.
export const SEED_CDN_HOSTS = ['cdn.shopify.com', 'static.wixstatic.com', 'images.squarespace-cdn.com', 'imagedelivery.net'];

/** Seeds the list once from the roaster websites (the allowlist before it was editable) plus the image CDNs; a later removal stays removed. */
export function seedTrustedHostsOnce(db: DatabaseSync): void {
  if (db.prepare(`SELECT 1 FROM site_settings WHERE key = 'trusted_hosts_seeded'`).get()) return;
  const websites = (db.prepare(`SELECT url FROM roaster_websites`).all() as { url: string }[]).map((r) => r.url);
  for (const input of [...websites, ...SEED_CDN_HOSTS]) if (bareHost(input)) addTrustedHost(db, input);
  db.prepare(`INSERT INTO site_settings (key, value) VALUES ('trusted_hosts_seeded', '1')`).run();
}

/** Read from an account DB (shared.db attached as `shared`). */
export function isTrustedHost(db: DatabaseSync, url: string): boolean {
  const host = bareHost(url);
  return !!host && !!db.prepare(`SELECT 1 FROM shared.trusted_hosts WHERE host = ?`).get(host);
}
