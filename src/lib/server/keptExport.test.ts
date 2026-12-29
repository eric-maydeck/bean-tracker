import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import JSZip from 'jszip';
import { createDb, currentAccountId } from './db';
import { bqUpload } from './bqUpload';
import { lastImport, undoImport } from './importBatches';
import { readBeanConquerorZip, regularZip } from './beanConquerorJson';
import { accountSizeBytes, forgetSize } from './accountSize';
import { dropKept, exportWallTime, isOlderThanKept, keepExport, keptPath, OlderExportError, readKept } from './keptExport';
import { fixtureZip } from './fixtures/beanconqueror/fixture';

vi.mock('node:fs', async (original) => {
  const actual = await original<typeof import('node:fs')>();
  return { ...actual, renameSync: vi.fn(actual.renameSync) };
});

vi.mock('./keptExport', async (original) => {
  const actual = await original<typeof import('./keptExport')>();
  return { ...actual, isOlderThanKept: vi.fn(actual.isOlderThanKept) };
});

const id = () => currentAccountId();
let db: ReturnType<typeof createDb>;
beforeEach(() => {
  db = createDb(':memory:');
  rmSync(keptPath(id()), { force: true });
});
afterEach(() => vi.useRealTimers());

const day = (d: number) => new Date(Date.UTC(2026, 11, d, 9, 14));
async function zipAt(date: Date, files: Record<string, unknown>): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(files)) zip.file(name, JSON.stringify(content), { date, createFolders: false });
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
const main = (bean: string, more: object = {}) => ({
  BEANS: [{ config: { uuid: bean, unix_timestamp: 1_772_000_000 }, name: bean, roaster: 'Acme' }], BREWS: [], ...more
});
const exportAt = (d: number, bean = 'a') => zipAt(day(d), { 'Beanconqueror.json': main(bean) });
const upload = async (bytes: Uint8Array) => {
  const r = await bqUpload(db, new File([bytes as BlobPart], 'Beanconqueror.zip'), { actor: 'sam' });
  if (!r.ok) throw new Error(r.error);
  return r;
};
const names = async () => Object.keys((await JSZip.loadAsync(readFileSync(keptPath(id())))).files).sort();
const file = () => readFileSync(keptPath(id()));

describe('the kept export', () => {
  it('keeps the zip an import read', async () => {
    const bytes = await fixtureZip();
    expect((await upload(bytes)).kept).toBe('kept');
    expect(statSync(keptPath(id())).mode & 0o777).toBe(0o600);
    const kept = (await readKept(id()))!;
    expect(await readBeanConquerorZip(kept.zip)).toEqual(await readBeanConquerorZip(bytes));
  });

  it('a full export keeps only the inner zip', async () => {
    const inner = await exportAt(1);
    const outer = new JSZip();
    outer.file('Export/Beanconqueror.zip', inner);
    outer.file('Export/photo.jpg', 'x');
    await upload(await outer.generateAsync({ type: 'uint8array' }));
    expect(new Uint8Array(file())).toEqual(inner);
  });

  it('a nested export is kept at the root', async () => {
    await upload(await zipAt(day(3), {
      'Export/Beanconqueror.json': main('a'), 'Export/Beanconqueror_Brews_1.json': [], '__MACOSX/x': 1
    }));
    expect(await names()).toEqual(['Beanconqueror.json', 'Beanconqueror_Brews_1.json']);
    expect((await readKept(id()))!.exportedAt).toBe('2026-12-03T09:14:00');
  });

  // Entries of spaces (a .json one is still valid JSON): a few KB zipped.
  async function padded(entries: Record<string, number>, first = 'Beanconqueror.json'): Promise<Uint8Array> {
    const zip = new JSZip();
    zip.file(first, JSON.stringify(main('a')), { date: day(1), createFolders: false });
    for (const [n, size] of Object.entries(entries)) zip.file(n, Buffer.alloc(size, ' ').fill('{}', 0, n.endsWith('.json') ? 2 : 0), { date: day(1), createFolders: false });
    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  }
  const MB = 1024 * 1024;

  it('an entry that inflates past the budget is refused', async () => {
    const bytes = await padded({ 'photo.jpg': 2 * MB });
    await expect(regularZip(bytes, { maxBytes: MB })).rejects.toThrow('too large');
    expect(await regularZip(bytes)).toEqual(bytes);
  });

  it('a huge json beside the one the import reads: imported, not kept', async () => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    const bytes = await padded({ 'Beanconqueror.json': 51 * MB }, 'a/Beanconqueror.json');
    expect(await upload(bytes)).toMatchObject({ kept: 'failed', changes: { beans: { new: 1 } } });
    expect(await readKept(id())).toBeNull();
  });

  it('photos and flow files do not count against the json budget', async () => {
    expect((await upload(await padded({ 'photo.jpg': MB, 'brews/b_flow_profile.json': 60 * MB }))).kept).toBe('kept');
  });

  it('blanks credentials', async () => {
    const settings = { visualizer_username: 'u', visualizer_password: 'p', cloud_ai_api_key: 'k', brew_rating: 5, language: 'en' };
    await upload(await zipAt(day(1), { 'Beanconqueror.json': main('a', { SETTINGS: [settings] }) }));
    const kept = (await readKept(id()))!;
    expect((await readBeanConquerorZip(kept.zip)).main).toMatchObject({
      SETTINGS: [{ visualizer_username: '', visualizer_password: '', cloud_ai_api_key: '', brew_rating: 5, language: 'en' }]
    });
    expect(kept.exportedAt).toBe('2026-12-01T09:14:00');
  });

  it('blanks the webhook login, set keys only', async () => {
    const webhook = { url: 'https://scale.test', basicUsername: 'u', basicPassword: 'p', bearerToken: 't' };
    await upload(await zipAt(day(1), { 'Beanconqueror.json': main('a', { SETTINGS: [{ brew_by_weight_webhook: webhook }] }) }));
    expect((await readBeanConquerorZip((await readKept(id()))!.zip)).main).toHaveProperty('SETTINGS', [
      { brew_by_weight_webhook: { url: 'https://scale.test', basicUsername: '', basicPassword: '', bearerToken: '' } }
    ]);
    const blank = { brew_by_weight_webhook: { url: '', basicUsername: '' }, visualizer_password: '' };
    const bytes = await zipAt(day(2), { 'Beanconqueror.json': main('a', { SETTINGS: [blank] }) });
    await upload(bytes);
    expect(new Uint8Array(file())).toEqual(bytes);
  });

  it('blanking keeps every emoji whole', async () => {
    const emoji = '\u{1F600}'.repeat(20_000);
    const more = { SETTINGS: [{ visualizer_password: 'p' }], a: emoji, b: `x${emoji}` };
    const zip = new JSZip();
    zip.file('Beanconqueror.json', new TextEncoder().encode(JSON.stringify(main('a', more))), { date: day(1) });
    await upload(await zip.generateAsync({ type: 'uint8array' }));
    expect((await readBeanConquerorZip((await readKept(id()))!.zip)).main).toMatchObject({ a: emoji, b: `x${emoji}` });
  });

  it("an older export doesn't replace a newer one", async () => {
    await upload(await exportAt(2, 'a'));
    const before = file();
    const older = await upload(await exportAt(1, 'b'));
    expect(older).toMatchObject({ kept: 'older', changes: { beans: { new: 1 } } });
    expect(file()).toEqual(before);
    expect(lastImport(db)).toMatchObject({ olderExport: true });
    expect((await upload(await exportAt(2, 'c'))).kept).toBe('kept');
    expect(file()).not.toEqual(before);
    expect(lastImport(db)).not.toHaveProperty('olderExport');
  });

  it('a failed import keeps nothing', async () => {
    const r = await bqUpload(db, new File(['hi'], 'x.zip'), { actor: 'sam' });
    expect(r.ok).toBe(false);
    expect(await readKept(id())).toBeNull();
  });

  it('a failed write leaves the import and the old file', async () => {
    await upload(await exportAt(1, 'a'));
    const before = file();
    vi.mocked(renameSync).mockImplementationOnce(() => { throw new Error('disk full'); });
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    expect(await upload(await exportAt(2, 'b'))).toMatchObject({ kept: 'failed', changes: { beans: { new: 1 } } });
    expect(file()).toEqual(before);
    expect(lastImport(db)).toMatchObject({ keptFailed: true });
    expect(readdirSync(dirname(keptPath(id()))).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('undo drops the zip it came from', async () => {
    const first = await upload(await exportAt(1, 'a'));
    const second = await upload(await exportAt(2, 'b'));
    const undo = (importId: number) => { undoImport(db, importId); dropKept(db, id(), importId); };
    undo(first.importId);
    expect(await readKept(id())).not.toBeNull();
    undo(second.importId);
    expect(await readKept(id())).toBeNull();

    const third = await upload(await exportAt(3, 'c'));
    writeFileSync(keptPath(id()), 'another file');
    undo(third.importId);
    expect(file().toString()).toBe('another file');
  });

  it.each([
    ['as uploaded', {}],
    ['rebuilt without credentials', { SETTINGS: [{ visualizer_password: 'p' }] }]
  ])('the same file twice: undoing the first import drops it (%s)', async (_name, more) => {
    const bytes = await zipAt(day(1), { 'Beanconqueror.json': main('a', more) });
    vi.useFakeTimers({ toFake: ['Date'] });
    const first = await upload(bytes);
    const before = file();
    vi.setSystemTime(Date.now() + 2100); // zip dates have 2 s steps: a clock-stamped rebuild would differ
    await upload(bytes);
    expect(file()).toEqual(before);
    undoImport(db, first.importId);
    dropKept(db, id(), first.importId);
    expect(await readKept(id())).toBeNull();
  });

  it.each([
    ['another export, restored by hand', () => exportAt(1, 'restored')],
    ['a damaged file', async () => new TextEncoder().encode('damaged')]
  ])("replaces a file the record doesn't describe: %s", async (_name, onDisk) => {
    await upload(await exportAt(3, 'a'));
    writeFileSync(keptPath(id()), await onDisk());
    expect((await upload(await exportAt(2, 'b'))).kept).toBe('kept');
    expect((await readKept(id()))!.exportedAt).toBe('2026-12-02T09:14:00');
  });

  it('keepExport refuses a zip older than the one kept meanwhile', async () => {
    await keepExport(db, id(), await exportAt(2, 'a'), 1);
    const before = file();
    await expect(keepExport(db, id(), await exportAt(1, 'b'), 2)).rejects.toThrow(OlderExportError);
    expect(file()).toEqual(before);
  });

  it('an upload that loses that race is told so, and its import says so', async () => {
    await upload(await exportAt(2, 'a'));
    const before = file();
    vi.mocked(isOlderThanKept).mockResolvedValueOnce(false); // checked before the newer one landed
    expect((await upload(await exportAt(1, 'b'))).kept).toBe('older');
    expect(file()).toEqual(before);
    expect(lastImport(db)).toMatchObject({ olderExport: true });
  });

  it('exportWallTime shows the entry date as written', async () => {
    expect(await exportWallTime(await zipAt(new Date(Date.UTC(2026, 11, 28, 9, 14)), { 'Beanconqueror.json': {} })))
      .toBe('2026-12-28T09:14:00');
  });

  it('counts in the account size', async () => {
    forgetSize(id());
    const before = accountSizeBytes(id());
    await upload(await exportAt(1));
    expect(accountSizeBytes(id())).toBe(before + statSync(keptPath(id())).size); // the upload forgot the cached size
  });
});
