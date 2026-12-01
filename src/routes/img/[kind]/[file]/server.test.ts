import { describe, it, expect } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createAccount } from '#lib/server/accounts.ts';
import { accountImagesRoot, sharedImagesRoot } from '#lib/server/imageCopies.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { GET } from './+server';

const put = (root: string, file: string, body: string) => {
  mkdirSync(join(root, 'coffees'), { recursive: true });
  writeFileSync(join(root, 'coffees', file), body);
};
const get = async (file: string) => {
  try {
    return await (await GET({ params: { kind: 'coffees', file } } as never)).text();
  } catch (e) {
    return (e as { status: number }).status;
  }
};

describe('GET /img/[kind]/[file] (no account)', () => {
  it('serves the shared folder, then the owner folder, else 404', async () => {
    const owner = createAccount(getSharedDb(), { username: 'owner1', role: 'owner' });
    const other = createAccount(getSharedDb(), { username: 'user1', role: 'user' });
    put(sharedImagesRoot(), `${'a'.repeat(64)}.webp`, 'shared');
    put(accountImagesRoot(owner.id), `${'b'.repeat(64)}.webp`, 'owners');
    put(accountImagesRoot(other.id), `${'c'.repeat(64)}.webp`, 'theirs');
    expect(await get(`${'a'.repeat(64)}.webp`)).toBe('shared');
    expect(await get(`${'b'.repeat(64)}.webp`)).toBe('owners');
    expect(await get(`${'c'.repeat(64)}.webp`)).toBe(404);
  });
});
