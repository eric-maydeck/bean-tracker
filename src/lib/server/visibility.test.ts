import { describe, it, expect, beforeEach } from 'vitest';
import { getSharedDb, resetSharedDbForTests, getSetting, publishOwnerOnce } from './sharedDb.ts';
import { createAccount, getAccount } from './accounts.ts';
import { SECTIONS, setVisibility, visibleSections } from './visibility.ts';

beforeEach(() => {
  delete process.env.ADMIN_PASSWORD_HASH;
  delete process.env.OWNER_USERNAME;
  resetSharedDbForTests();
});

describe('visibleSections', () => {
  const sees = (a: Parameters<typeof visibleSections>[0], canSeePrivate = false) => [...visibleSections(a, { canSeePrivate })];
  const all = SECTIONS.join(',');
  it('a Private account shows a visitor nothing, the owner and admins everything', () => {
    expect(sees({ visibility: 'private', publicSections: all })).toEqual([]);
    expect(sees({ visibility: 'private', publicSections: all }, true)).toEqual([...SECTIONS]);
  });
  it('Public shows the checked sections only', () => {
    expect(sees({ visibility: 'public', publicSections: 'coffees,gear' })).toEqual(['coffees', 'gear']);
    expect(sees({ visibility: 'public', publicSections: 'coffees' }, true)).toEqual([...SECTIONS]);
    expect(sees({ visibility: 'public', publicSections: SECTIONS.filter((s) => s !== 'stats').join(',') })).not.toContain('stats');
  });
});

describe('setVisibility and the migration', () => {
  it('new accounts are Private with every section checked', () => {
    const db = getSharedDb();
    const id = createAccount(db, { username: 'newbie', role: 'user' }).id;
    expect(getAccount(db, id)).toMatchObject({ visibility: 'private', publicSections: SECTIONS.join(',') });
  });
  it('stores sections in canonical order and rejects unknown keys', () => {
    const db = getSharedDb();
    const id = createAccount(db, { username: 'newbie', role: 'user' }).id;
    setVisibility(db, id, 'public', ['gear', 'coffees']);
    expect(getAccount(db, id)).toMatchObject({ visibility: 'public', publicSections: 'coffees,gear' });
    expect(() => setVisibility(db, id, 'public', ['nope' as never])).toThrow(/unknown section/);
    expect(() => setVisibility(db, id, 'hidden' as never, [])).toThrow(/bad visibility/);
  });
  it('the owner goes Public once; a later Private choice sticks', () => {
    const db = getSharedDb();
    publishOwnerOnce(db);
    expect(getSetting(db, 'owner_public_set')).toBeNull(); // no owner yet: marker stays unset
    const id = createAccount(db, { username: 'owner1', role: 'owner' }).id;
    const other = createAccount(db, { username: 'newbie', role: 'user' }).id;
    publishOwnerOnce(db);
    expect(getAccount(db, id)!.visibility).toBe('public');
    expect(getAccount(db, other)!.visibility).toBe('private');
    setVisibility(db, id, 'private', []);
    publishOwnerOnce(db);
    expect(getAccount(db, id)!.visibility).toBe('private');
  });
});
