import { describe, it, expect, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { rewriteStoredPaths, rewriteStoredPathsAtBoot } from './legacyPaths';
import { getSetting } from './sharedDb';

const mk = (urls: string[]) => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE short_links (code TEXT PRIMARY KEY, url TEXT, created_at TEXT, last_used_at TEXT); CREATE TABLE site_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  urls.forEach((u, i) => db.prepare('INSERT INTO short_links VALUES (?, ?, ?, ?)').run(`c${i}`, u, 'x', 'x'));
  return db;
};
const urls = (db: DatabaseSync) => (db.prepare('SELECT url FROM short_links ORDER BY code').all() as { url: string }[]).map((r) => r.url);

describe('rewriteStoredPaths', () => {
  it('moves old links once and leaves new ones', () => {
    const db = mk(['/stats?tab=gear', '/users/x/pick', '/coffees/a-b']);
    expect(rewriteStoredPaths(db, 'owner1')).toBe(2);
    expect(urls(db)).toEqual(['/users/owner1/stats?tab=gear', '/users/x/pick', '/users/owner1/coffees/a-b']);
    expect(getSetting(db, 'paths_rewritten')).toBe('1');
    expect(rewriteStoredPaths(db, 'owner1')).toBe(0);
  });

  it('keeps both rows when the new form already exists, and still sets the marker', () => {
    const db = mk(['/stats', '/users/owner1/stats', '/pick']);
    expect(rewriteStoredPaths(db, 'owner1')).toBe(1);
    expect(urls(db)).toEqual(['/stats', '/users/owner1/stats', '/users/owner1/pick']);
    expect(getSetting(db, 'paths_rewritten')).toBe('1');
  });

  it('boot step does not throw without an owner', () => {
    const db = mk(['/stats']);
    db.exec('CREATE TABLE accounts (username TEXT, role TEXT)');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => rewriteStoredPathsAtBoot(db)).not.toThrow();
    expect(urls(db)).toEqual(['/stats']);
  });
});
