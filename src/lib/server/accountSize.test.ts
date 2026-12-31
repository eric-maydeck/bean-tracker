import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { accountDir, currentAccountId, getDb, setTestAccount } from './db';
import { getSharedDb } from './sharedDb';
import { createAccount, updateAccount } from './accounts';
import { getActiveAlerts } from './alerts';
import { getUserKv } from './userKv';
import { accountSizeBytes, assertUnderLimit, checkSizeAlert, forgetSize, OverLimitError } from './accountSize';
import { bqUpload } from './bqUpload';
import { fixtureZip } from './fixtures/beanconqueror/fixture';

const MB = 1024 * 1024;
const id = () => currentAccountId();
// Sets the account's total stored size to about `mb` MB (pads a file) and the limit to 10 MB.
function stored(mb: number) {
  updateAccount(getSharedDb(), id(), { sizeLimitMb: 10 });
  mkdirSync(join(accountDir(id()), 'images'), { recursive: true });
  const pad = join(accountDir(id()), 'images', 'pad.bin');
  writeFileSync(pad, '');
  forgetSize(id());
  writeFileSync(pad, Buffer.alloc(Math.max(0, Math.round(mb * MB) - accountSizeBytes(id())))); // the db file counts too
  forgetSize(id());
}
const sizeAlerts = () => getActiveAlerts(getDb()).filter((a) => a.source === 'size');

beforeAll(() => setTestAccount(createAccount(getSharedDb(), { username: 'size-test', role: 'user' }).id));
beforeEach(() => {
  getDb().prepare('DELETE FROM alerts').run();
  getDb().prepare(`DELETE FROM user_kv WHERE key = 'size_alert'`).run();
});

describe('accountSize', () => {
  it('sums nested files', () => {
    stored(1);
    mkdirSync(join(accountDir(id()), 'a', 'b'), { recursive: true });
    writeFileSync(join(accountDir(id()), 'a', 'b', 'x'), Buffer.alloc(1000));
    forgetSize(id());
    expect(accountSizeBytes(id())).toBeGreaterThanOrEqual(MB + 1000);
  });
  it('refuses a BQ upload when over, with the message', async () => {
    stored(11);
    expect(() => assertUnderLimit(id())).toThrow(OverLimitError);
    const r = await bqUpload(getDb(), new File([(await fixtureZip()) as BlobPart], 'Beanconqueror.zip'), { actor: null });
    expect(r).toEqual({ ok: false, error: 'This account is over its 10 MB limit. Ask an admin to raise it.' });
  });
  it('alerts once per crossing of 90%', () => {
    stored(8.9);
    checkSizeAlert(getDb(), id());
    expect(sizeAlerts()).toHaveLength(0);
    stored(9.1);
    checkSizeAlert(getDb(), id());
    checkSizeAlert(getDb(), id());
    expect(sizeAlerts()).toHaveLength(1);
    expect(sizeAlerts()[0].message).toBe('Your account is at 91% of its 10 MB limit.');
    expect(getUserKv(getDb(), 'admin', 'size_alert')).toBe(true);
    stored(5);
    checkSizeAlert(getDb(), id());
    expect(getUserKv(getDb(), 'admin', 'size_alert')).toBe(false);
    stored(9.1);
    checkSizeAlert(getDb(), id());
    expect(sizeAlerts()).toHaveLength(2);
  });
});
