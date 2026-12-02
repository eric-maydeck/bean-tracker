import { describe, it, expect, vi } from 'vitest';
import { getDb } from './db';
import { bqUpload } from './bqUpload';
import { fixtureZip } from './fixtures/beanconqueror/fixture';
import { MAX_UPLOAD_BYTES } from './beanConquerorJson';

vi.mock('./brewNow/outcome', () => ({ linkMarks: vi.fn(() => 0) }));

const file = (bytes: Uint8Array, name = 'Beanconqueror.zip') => new File([bytes as BlobPart], name);

describe('bqUpload', () => {
  it('needs a file', async () => {
    expect(await bqUpload(getDb(), null)).toEqual({ ok: false, error: 'No file uploaded' });
    expect(await bqUpload(getDb(), 'text')).toEqual({ ok: false, error: 'No file uploaded' });
  });
  it('refuses over 20 MB without reading it', async () => {
    const r = await bqUpload(getDb(), file(new Uint8Array(MAX_UPLOAD_BYTES + 1)));
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/over 20 MB/) });
  });
  it('turns a bad zip into a message', async () => {
    expect(await bqUpload(getDb(), file(new TextEncoder().encode('hi')))).toEqual({ ok: false, error: 'Could not read that file as a .zip' });
  });
  it('imports a real export', async () => {
    const r = await bqUpload(getDb(), file(await fixtureZip()));
    expect(r).toMatchObject({ ok: true, changes: { beans: { new: 10 } } });
  });
});
