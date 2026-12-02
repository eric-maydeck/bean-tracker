import { describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { createDb } from './db.ts';
import { sharedTablesSchema } from './schema.ts';
import {
  SEED_CDN_HOSTS, InvalidTrustedHostError, addTrustedHost, bareHost, isTrustedHost, listTrustedHosts, removeTrustedHost, seedTrustedHostsOnce
} from './trustedHosts.ts';

const shared = () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE site_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL); ${sharedTablesSchema}`);
  return db;
};

describe('bareHost', () => {
  it('takes a URL or a bare host to a lowercase host without www.', () => {
    expect(bareHost('https://WWW.Sey.Example/p?x=1')).toBe('sey.example');
    expect(bareHost(' sey.example ')).toBe('sey.example');
    expect(bareHost('sey.example/path')).toBe('sey.example');
  });
  it('refuses non-web schemes, single labels and junk', () => {
    for (const s of ['javascript:alert(1)', 'ftp://sey.example', 'localhost', '', 'not a host']) expect(bareHost(s), s).toBeNull();
  });
});

describe('trusted hosts list', () => {
  it('adds (normalized, idempotent), lists A-Z with ISO addedAt, and removes', () => {
    const db = shared();
    expect(addTrustedHost(db, 'https://www.Zeta.example/x')).toBe('zeta.example');
    addTrustedHost(db, 'alpha.example');
    addTrustedHost(db, 'ZETA.example');
    const rows = listTrustedHosts(db);
    expect(rows.map((r) => r.host)).toEqual(['alpha.example', 'zeta.example']);
    expect(rows[0].addedAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    removeTrustedHost(db, 'https://www.zeta.example');
    expect(listTrustedHosts(db).map((r) => r.host)).toEqual(['alpha.example']);
  });
  it('throws InvalidTrustedHostError with a message on a bad host', () => {
    expect(() => addTrustedHost(shared(), 'javascript:alert(1)')).toThrow(InvalidTrustedHostError);
    expect(() => addTrustedHost(shared(), '  ')).toThrow('Not a web address: (empty)');
  });
  it('seeds once from roaster websites plus the image CDNs; a removed host stays removed', () => {
    const db = shared();
    db.prepare(`INSERT INTO roaster_websites (roaster, url) VALUES ('Sey', 'https://www.seycoffee.com'), ('Bad', 'not a url')`).run();
    seedTrustedHostsOnce(db);
    expect(listTrustedHosts(db).map((r) => r.host).sort()).toEqual(['seycoffee.com', ...SEED_CDN_HOSTS].sort());
    removeTrustedHost(db, 'seycoffee.com');
    seedTrustedHostsOnce(db);
    expect(listTrustedHosts(db).map((r) => r.host)).not.toContain('seycoffee.com');
  });
  it('isTrustedHost reads shared.trusted_hosts from an account DB', () => {
    const db = createDb(':memory:');
    db.prepare(`INSERT INTO shared.trusted_hosts (host, added_at) VALUES ('cdn.shopify.com', 'x')`).run();
    expect(isTrustedHost(db, 'https://cdn.shopify.com/s/files/a.jpg')).toBe(true);
    expect(isTrustedHost(db, 'https://evil.example/')).toBe(false);
  });
});
