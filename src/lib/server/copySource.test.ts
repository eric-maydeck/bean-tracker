import { beforeAll, describe, expect, it } from 'vitest';
import { currentAccountId, withAccount } from './db';
import { getSharedDb } from './sharedDb';
import { createAccount, updateAccount } from './accounts';
import { setVisibility } from './visibility';
import { copySource, readFromAccount } from './copySource';

let A: number, B: number;
beforeAll(() => {
  const s = getSharedDb();
  [A, B] = ['a', 'b'].map((u) => createAccount(s, { username: u, role: 'user' }).id);
});
const viewerA = () => ({ id: A, role: 'user' as const });

describe('copySource', () => {
  it('finds a public section', () => {
    setVisibility(getSharedDb(), B, 'public', ['recipes']);
    expect(copySource(viewerA(), 'b', 'recipes')).toEqual({ id: B, username: 'b', gearHidden: true });
  });
  it('says whether the source\'s gear is hidden from the viewer', () => {
    setVisibility(getSharedDb(), B, 'public', ['recipes', 'gear']);
    expect(copySource(viewerA(), 'b', 'recipes')?.gearHidden).toBe(false);
    setVisibility(getSharedDb(), B, 'public', ['recipes']);
    expect(copySource(viewerA(), 'b', 'recipes')?.gearHidden).toBe(true);
    expect(copySource({ id: A, role: 'admin' }, 'b', 'recipes')?.gearHidden).toBe(false);
  });
  it('refuses a private account or section', () => {
    setVisibility(getSharedDb(), B, 'private', ['recipes']);
    expect(copySource(viewerA(), 'b', 'recipes')).toBeNull();
    setVisibility(getSharedDb(), B, 'public', ['recipes']);
    expect(copySource(viewerA(), 'b', 'coffees')).toBeNull();
  });
  it('an admin may copy from a hidden section', () => {
    setVisibility(getSharedDb(), B, 'private', []);
    expect(copySource({ id: A, role: 'admin' }, 'b', 'coffees')).not.toBeNull();
  });
  it('refuses self, unknown and disabled', () => {
    setVisibility(getSharedDb(), B, 'public', ['recipes']);
    expect(copySource(viewerA(), 'a', 'recipes')).toBeNull();
    expect(copySource(viewerA(), 'nobody', 'recipes')).toBeNull();
    updateAccount(getSharedDb(), B, { status: 'disabled' });
    expect(copySource(viewerA(), 'b', 'recipes')).toBeNull();
    updateAccount(getSharedDb(), B, { status: 'active' });
  });
  it('refuses a section hidden since', () => {
    setVisibility(getSharedDb(), B, 'public', ['recipes']);
    expect(copySource(viewerA(), 'b', 'recipes')).not.toBeNull();
    setVisibility(getSharedDb(), B, 'public', []);
    expect(copySource(viewerA(), 'b', 'recipes')).toBeNull();
  });
});

describe('readFromAccount', () => {
  it('reads the source and restores the caller', () => {
    withAccount(A, () => {
      expect(readFromAccount(B, () => currentAccountId())).toBe(B);
      expect(currentAccountId()).toBe(A);
    });
  });
});
