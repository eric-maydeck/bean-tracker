import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyToAccount, showCopyButton } from './copyToAccount.ts';

afterEach(() => vi.unstubAllGlobals());
const reply = (status: number, body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));

describe('showCopyButton', () => {
  it("shows only to a signed-in visitor on someone else's page, not while viewing as someone", () => {
    expect(showCopyButton({ signedIn: true, canEdit: false, viewingAs: null })).toBe(true);
    expect(showCopyButton({ signedIn: false, canEdit: false, viewingAs: null })).toBe(false);
    expect(showCopyButton({ signedIn: true, canEdit: true, viewingAs: null })).toBe(false);
    expect(showCopyButton({ signedIn: true, canEdit: false, viewingAs: { name: 'x' } })).toBe(false);
  });
});

describe('copyToAccount', () => {
  it("posts the body to the visitor's own copy endpoint and returns the href", async () => {
    reply(200, { href: '/users/me/coffees/x' });
    expect(await copyToAccount('/users/me', { kind: 'coffee' })).toEqual({ href: '/users/me/coffees/x' });
    const [url, init] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe('/users/me/api/copy');
    expect(JSON.parse(init.body)).toEqual({ kind: 'coffee' });
  });
  it('returns a 409 body as a conflict', async () => {
    reply(409, { conflict: { kind: 'recipe', name: 'A', suggested: 'A (from b)' } });
    expect(await copyToAccount('/users/me', {})).toEqual({ conflict: { kind: 'recipe', name: 'A', suggested: 'A (from b)' } });
  });
  it('maps 404 and other failures to an error text', async () => {
    reply(404, { error: 'Not found' });
    expect(await copyToAccount('/users/me', {})).toEqual({ error: 'Not found' });
    reply(413, {});
    expect(await copyToAccount('/users/me', {})).toEqual({ error: 'Could not copy that.' });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect(await copyToAccount('/users/me', {})).toEqual({ error: 'Could not copy that.' });
  });
});
