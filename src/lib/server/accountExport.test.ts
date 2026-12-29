import { describe, it, expect } from 'vitest';
import { mkdirSync, writeFileSync, readdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import JSZip from 'jszip';
import { exportAccountZip } from './accountExport.ts';
import { accountDir, getDb, setTestAccount } from './db.ts';
import { getSharedDb } from './sharedDb.ts';
import { accountImagesRoot } from './imageCopies.ts';

const tmpFiles = () => new Set(readdirSync(tmpdir()).filter((n) => n.startsWith('bt-export-')));

describe('exportAccountZip', () => {
  it('zips the database, images and readable files, with no secrets, and cleans up', async () => {
    setTestAccount(1);
    getSharedDb().prepare(`INSERT OR IGNORE INTO accounts (id, username, role, created_at) VALUES (1, 'tester', 'owner', 0)`).run();
    mkdirSync(join(accountImagesRoot(1), 'sub'), { recursive: true });
    writeFileSync(join(accountImagesRoot(1), 'sub', 'a.jpg'), 'img');
    const before = tmpFiles();

    const { filename, body } = await exportAccountZip(1);
    const made = [...tmpFiles()].filter((n) => !before.has(n)); // other runs may add dirs too, so track only the new names
    expect(made.length).toBeGreaterThan(0);
    expect(filename).toMatch(/^bean-tracker-tester-\d{4}-\d{2}-\d{2}\.zip$/);
    // a write while the export streams must not break it
    getDb().prepare(`INSERT INTO coffees (roaster, coffee_name, created_at, updated_at) VALUES ('R', 'during', 'x', 'x')`).run();
    const buf = Buffer.from(await new Response(body).arrayBuffer());

    const zip = await JSZip.loadAsync(buf);
    const names = Object.keys(zip.files);
    expect(names).toContain('account.db');
    expect(names).toContain('images/sub/a.jpg');
    for (const n of ['coffees.csv', 'brews.csv', 'data.json', 'README.txt']) expect(names).toContain(n);
    expect(names).not.toContain('Beanconqueror.zip');
    // the readable files come from the same snapshot as account.db
    expect(await zip.file('data.json')!.async('string')).not.toContain('during');
    expect(names.some((n) => n.includes('shared.db'))).toBe(false);

    const dir = mkdtempSync(join(tmpdir(), 'bt-check-'));
    writeFileSync(join(dir, 'x.db'), await zip.file('account.db')!.async('nodebuffer'));
    const db = new DatabaseSync(join(dir, 'x.db'));
    expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
    const cols = (db.prepare(`SELECT p.name c FROM sqlite_master m, pragma_table_info(m.name) p WHERE m.type = 'table'`).all() as { c: string }[]).map((r) => r.c);
    for (const bad of ['password_hash', 'totp_secret', 'upload_key_hash', 'code_hash', 'token_hash']) expect(cols).not.toContain(bad);
    db.close();
    for (const n of made) expect(tmpFiles().has(n)).toBe(false);

    writeFileSync(join(accountDir(1), 'bq-export.zip'), 'kept');
    const again = await JSZip.loadAsync(Buffer.from(await new Response((await exportAccountZip(1)).body).arrayBuffer()));
    expect(await again.file('Beanconqueror.zip')!.async('string')).toBe('kept');
  });
});
