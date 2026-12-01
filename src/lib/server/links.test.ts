import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { getSharedDb, resetSharedDbForTests } from './sharedDb.ts';
import { createAccount } from './accounts.ts';
import { createLink, findLiveLink, consumeLink } from './links.ts';

const DAY = 86_400_000;
beforeEach(() => {
  process.env.DB_PATH = ':memory:';
  delete process.env.ADMIN_PASSWORD_HASH;
  delete process.env.OWNER_USERNAME;
  resetSharedDbForTests();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe('links', () => {
  it('invite expires after 14 days', () => {
    const db = getSharedDb();
    const t = createLink(db, { kind: 'invite', role: 'admin', createdBy: null });
    vi.advanceTimersByTime(14 * DAY - 1000);
    expect(findLiveLink(db, t, 'invite')).toMatchObject({ kind: 'invite', role: 'admin', accountId: null });
    vi.advanceTimersByTime(2000);
    expect(findLiveLink(db, t, 'invite')).toBeNull();
    expect(consumeLink(db, t, 'invite')).toBe(false);
  });

  it('reset after 24 hours', () => {
    const db = getSharedDb();
    const a = createAccount(db, { username: 'amy', role: 'user' });
    const t = createLink(db, { kind: 'reset', accountId: a.id, createdBy: null });
    expect(findLiveLink(db, t, 'reset')?.accountId).toBe(a.id);
    expect(findLiveLink(db, t, 'invite')).toBeNull();
    vi.advanceTimersByTime(DAY + 1000);
    expect(findLiveLink(db, t, 'reset')).toBeNull();
  });

  it('consumeLink is single-use under a race', () => {
    const db = getSharedDb();
    const t = createLink(db, { kind: 'invite', role: 'user', createdBy: null });
    const wins = [consumeLink(db, t, 'invite'), consumeLink(db, t, 'invite')];
    expect(wins.filter(Boolean)).toHaveLength(1);
    expect(findLiveLink(db, t, 'invite')).toBeNull();
  });

  it('stores only the hash', () => {
    const db = getSharedDb();
    const t = createLink(db, { kind: 'invite', role: 'user', createdBy: null });
    expect(JSON.stringify(db.prepare(`SELECT * FROM links`).all())).not.toContain(t);
  });
});
