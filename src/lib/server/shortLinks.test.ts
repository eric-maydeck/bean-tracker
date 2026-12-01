import { describe, it, expect, beforeEach } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { createDb } from './db';
import {
  allowShortLinkCreate,
  isShareablePath,
  canonicalSharePath,
  createShortLink,
  resolveShortLink,
  SHORT_LINK_MAX_ROWS
} from './shortLinks';

let db: DatabaseSync;
beforeEach(() => {
  db = createDb(':memory:');
});
const day = 24 * 60 * 60 * 1000;
const t0 = new Date('2026-09-27T00:00:00Z');

describe('isShareablePath', () => {
  it('accepts site pages with queries', () => {
    for (const u of [
      '/users/tester/coffees',
      '/users/tester/coffees?status=all&q=lume',
      '/users/tester/coffees/2026-h-s-some-coffee',
      '/users/tester/stats?tab=leaderboards&rank=grams',
      '/users/tester/on-deck?show=decaf',
      '/users/tester/pick',
      '/users/tester/pick?game=d20&rules=default',
      '/users/tester/subscriptions?view=list'
    ])
      expect(isShareablePath(u)).toBe(true);
  });
  it('refuses everything else', () => {
    for (const u of [
      'https://evil.com/coffees',
      '//evil.com/coffees',
      '/login',
      '/api/coffees/commit-batch',
      '/s/abc',
      '/users/tester/account',
      '/users/../coffees',
      '/users/te/coffees',
      '/users/tester/coffees/a/b',
      'coffees',
      '',
      42,
      null,
      '/coffees?' + 'x'.repeat(2048)
    ])
      expect(isShareablePath(u)).toBe(false);
  });
});

describe('canonicalSharePath', () => {
  it('strips embedded newlines that would break a redirect Location header', () => {
    expect(canonicalSharePath('/users/tester/\ncoffees')).toBe('/users/tester/coffees');
  });
  it('percent-encodes non-ASCII query characters', () => {
    expect(canonicalSharePath('/users/tester/coffees?q=café')).toBe('/users/tester/coffees?q=caf%C3%A9');
  });
});

describe('create / resolve', () => {
  it('creates a 6-char base62 code and resolves it', () => {
    const code = createShortLink(db, '/users/tester/coffees?q=lume', t0);
    expect(code).toMatch(/^[0-9A-Za-z]{6}$/);
    expect(resolveShortLink(db, code, t0)).toBe('/users/tester/coffees?q=lume');
  });
  it('dedupes identical urls', () => {
    expect(createShortLink(db, '/stats', t0)).toBe(createShortLink(db, '/stats', t0));
  });
  it('normalizes a stored newline path so it round-trips to a valid redirect target', () => {
    const canonical = canonicalSharePath('/users/tester/\ncoffees')!;
    const code = createShortLink(db, canonical, t0);
    const resolved = resolveShortLink(db, code, t0)!;
    expect(resolved).toBe('/users/tester/coffees');
    expect(() => new Response(null, { status: 303, headers: { Location: resolved } })).not.toThrow();
  });
  it('normalizes a non-ASCII query to a percent-encoded path that a redirect Location header accepts', () => {
    const canonical = canonicalSharePath('/users/tester/coffees?q=café')!;
    const code = createShortLink(db, canonical, t0);
    const resolved = resolveShortLink(db, code, t0)!;
    expect(resolved).toBe('/users/tester/coffees?q=caf%C3%A9');
    expect(() => new Response(null, { status: 303, headers: { Location: resolved } })).not.toThrow();
  });
  it('dedupes inputs that differ only by normalization to one code', () => {
    const a = createShortLink(db, canonicalSharePath('/users/tester/\ncoffees')!, t0);
    const b = createShortLink(db, canonicalSharePath('/users/tester/coffees')!, t0);
    expect(a).toBe(b);
  });
  it('unknown codes resolve to null', () => {
    expect(resolveShortLink(db, 'nope00', t0)).toBeNull();
  });
  it('expires after 365 days unused, and resolving refreshes the clock', () => {
    const code = createShortLink(db, '/on-deck', t0);
    expect(resolveShortLink(db, code, new Date(t0.getTime() + 300 * day))).toBe('/on-deck');
    expect(resolveShortLink(db, code, new Date(t0.getTime() + 600 * day))).toBe('/on-deck'); // 300d since last use
    expect(resolveShortLink(db, code, new Date(t0.getTime() + 1000 * day))).toBeNull();
  });
  it('evicts least-recently-used rows past the cap', () => {
    const insert = db.prepare('INSERT INTO short_links (code, url, created_at, last_used_at) VALUES (?, ?, ?, ?)');
    for (let i = 0; i < SHORT_LINK_MAX_ROWS; i++) {
      const ts = new Date(t0.getTime() + i * 1000).toISOString();
      insert.run(`c${String(i).padStart(5, '0')}`, `/coffees?q=${i}`, ts, ts);
    }
    createShortLink(db, '/stats', new Date(t0.getTime() + day));
    const { n } = db.prepare('SELECT COUNT(*) n FROM short_links').get() as { n: number };
    expect(n).toBe(SHORT_LINK_MAX_ROWS);
    expect(resolveShortLink(db, 'c00000', t0)).toBeNull(); // oldest evicted
  });
});

describe('allowShortLinkCreate', () => {
  it('allows 30 per IP per hour, tracks IPs apart, and recovers', () => {
    const t0 = 1_000_000;
    for (let i = 0; i < 30; i++) expect(allowShortLinkCreate('1.1.1.1', t0 + i)).toBe(true);
    expect(allowShortLinkCreate('1.1.1.1', t0 + 100)).toBe(false);
    expect(allowShortLinkCreate('2.2.2.2', t0 + 100)).toBe(true);
    expect(allowShortLinkCreate('1.1.1.1', t0 + 60 * 60 * 1000 + 30)).toBe(true);
  });
});
