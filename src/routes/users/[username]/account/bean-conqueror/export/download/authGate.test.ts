import { describe, expect, it } from 'vitest';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { createAccount } from '#lib/server/accounts.ts';
import { GET } from './+server';

const url = new URL('https://beans.example/users/x/account/bean-conqueror/export/download');
const event = (locals: unknown) => ({ params: { username: 'x' }, locals, url }) as never;

describe('export download guard', () => {
  it('redirects a signed-out visitor to sign in, and gives another account a 403', async () => {
    await expect(GET(event({ canEdit: false, account: null }))).rejects.toMatchObject({
      status: 303, location: '/login?redirectTo=%2Fusers%2Fx%2Faccount%2Fbean-conqueror%2Fexport%2Fdownload'
    });
    const account = createAccount(getSharedDb(), { username: 'visitor-export', role: 'user' });
    await expect(GET(event({ canEdit: false, account }))).rejects.toMatchObject({ status: 403 });
  });
});
