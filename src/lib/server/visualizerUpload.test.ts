import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDb } from './db';
import { importBeanConquerorData } from './beanconqueror';
import { compactFlow } from './bcFlow';
import { hashPassword } from './auth';
import { getSharedDb, resetSharedDbForTests } from './sharedDb';
import { createAccount, findByUsername, newToken, renameAccount, updateAccount } from './accounts';
import {
  verifyUploadAuth,
  parseShot,
  saveShot,
  uploadStatus,
  ShotError
} from './visualizerUpload';

const UUID = '0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0';
const sample = (n: number, k: number) =>
  Array.from({ length: n }, (_, i) => ({ brew_time: `${Math.floor(i / 4)}.${i % 4}`, actual_smoothed_weight: i * k }));
const payload = (over: Record<string, unknown> = {}) => ({
  application: 'BEANCONQUEROR',
  visualizerId: 'whatever-id',
  brew: { config: { uuid: UUID } },
  brewFlow: { weight: sample(40, 1) },
  ...over
});
const basic = (user: string, pw: string) => 'Basic ' + Buffer.from(`${user}:${pw}`).toString('base64');
const shot = (k: number, uuid = UUID) => {
  const flow = compactFlow({ weight: sample(40, k) });
  if (!flow) throw new Error('fixture');
  return { uuid, flow };
};

describe('saveShot / uploadStatus', () => {
  it('a reading failure does not fail an upload whose flow is stored', async () => {
    const db = createDb(':memory:');
    db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bc_uuid, water_amount_g, ground_coffee_g, has_flow_profile, imported_at) VALUES ('2026-01-01T00:00:00Z', ?, 300, 18, 1, 'x')`).run(UUID);
    db.exec('DROP TABLE brew_pour_readings');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(saveShot(db, shot(1))).toEqual({ id: UUID });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    expect(db.prepare('SELECT COUNT(*) n FROM beanconqueror_brew_flows').get()).toEqual({ n: 1 });
  });
  it('an upload into account A leaves account B untouched', () => {
    const a = createDb(':memory:');
    const b = createDb(':memory:');
    saveShot(a, shot(1));
    expect(uploadStatus(a).lastUploadAt).toBeTruthy();
    expect(uploadStatus(b)).toMatchObject({ lastUploadAt: null, flows: 0 });
  });
  it('upserts one row per uuid, second weights win, same id returned', async () => {
    const db = createDb(':memory:');
    const a = saveShot(db, shot(1));
    const b = saveShot(db, shot(2));
    expect(a).toEqual({ id: UUID });
    expect(b).toEqual(a);
    const rows = db.prepare('SELECT * FROM beanconqueror_brew_flows').all() as { weights: string; points: number; format: number; step_ms: number }[];
    expect(rows).toHaveLength(1);
    expect(rows[0].weights).toBe(JSON.stringify(shot(2).flow.w));
    expect(rows[0]).toMatchObject({ format: 1, step_ms: 50, points: shot(2).flow.w.length });
    const w = JSON.parse(rows[0].weights);
    expect(w.every(Number.isInteger)).toBe(true);
    expect(uploadStatus(db).lastUploadAt).toBeTruthy();
  });

  it('counts a flow without a brew as waiting until the zip import brings the brew', async () => {
    const db = createDb(':memory:');
    saveShot(db, shot(1));
    expect(uploadStatus(db)).toMatchObject({ flows: 1, joined: 0, waiting: 1, brewsWithFlow: 0 });
    const brew = { bcUuid: UUID, bcCreatedAt: '2026-06-01T12:00:00.000Z', beanId: null, preparationId: null, millId: null, grindSetting: null, groundCoffeeG: 20, brewTemperature: null, beanType: null, grindSpeedRpm: null, grindTime: null, profile: null, preparationTools: null, toolUuids: [], temperatureTime: null, brewTime: null, bloomTime: null, firstDripTime: null, waterAmountG: null, coffeeType: null, coffeeConcentration: null, rating: 7, notes: null, beverageQuantity: null, tdsPercent: null, extractionYieldPercent: null, brewRatio: null, beanAgeDays: null, bcArchived: false, water: null, hasFlowProfile: true };
    importBeanConquerorData(db, { beans: [], beanOrigins: [], methods: [], grinders: [], brews: [brew] });
    expect(uploadStatus(db)).toMatchObject({ flows: 1, joined: 1, waiting: 0, brewsWithFlow: 1 });
  });

  it('boot migration keeps flows when createDb runs again on the same file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vu-'));
    try {
      const path = join(dir, 't.db');
      saveShot(createDb(path), shot(1));
      expect(uploadStatus(createDb(path)).flows).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('parseShot', () => {
  it('returns uuid + compact flow, ignoring visualizerId', async () => {
    const r = parseShot(payload({ visualizerId: 'never-issued' }));
    expect(r.uuid).toBe(UUID);
    expect(r.flow).toEqual(shot(1).flow);
  });

  it('rejects with exact messages and status 400', async () => {
    const cases: [unknown, string][] = [
      [payload({ application: 'OTHER' }), 'Not a Bean Conqueror upload'],
      [null, 'Not a Bean Conqueror upload'],
      [payload({ brew: { config: { uuid: 'nope' } } }), 'Missing brew id'],
      [payload({ brew: {} }), 'Missing brew id'],
      [payload({ brew: { config: { uuid: '-'.repeat(36) } } }), 'Missing brew id'],
      ['a string', 'Not a Bean Conqueror upload'],
      [payload({ brewFlow: { weight: [] } }), 'This brew has no flow data'],
      [payload({ brewFlow: undefined }), 'This brew has no flow data']
    ];
    for (const [input, msg] of cases) {
      try {
        parseShot(input);
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(ShotError);
        expect((e as ShotError).message).toBe(msg);
        expect((e as ShotError).status).toBe(400);
      }
    }
  });
});

describe('verifyUploadAuth', () => {
  let key: string;
  beforeEach(() => {
    resetSharedDbForTests();
    const db = getSharedDb();
    createAccount(db, { username: 'ivy', role: 'owner', passwordHash: hashPassword('sign-in-pw') });
    key = setKey('ivy');
  });
  const setKey = (name: string) => {
    const db = getSharedDb();
    const t = newToken();
    updateAccount(db, findByUsername(db, name)!.id, { uploadKeyHash: t.hash });
    return t.token;
  };

  it('right username and key accepted', async () => {
    expect(await verifyUploadAuth(basic('ivy', key))).toBe(true);
    expect(await verifyUploadAuth(basic('IVY', key))).toBe(true);
    expect(await verifyUploadAuth(basic('u', key).replace('Basic', 'basic'))).toBe(false);
  });

  it('the old username still works after a rename; a wrong key still fails', async () => {
    renameAccount(getSharedDb(), findByUsername(getSharedDb(), 'ivy')!.id, 'ivy2');
    expect(await verifyUploadAuth(basic('ivy', key))).toBe(true);
    expect(await verifyUploadAuth(basic('ivy', 'wrong'))).toBe(false);
  });

  it('wrong key, other username, disabled owner, malformed header → false', async () => {
    const db = getSharedDb();
    expect(await verifyUploadAuth(basic('ivy', 'wrong'))).toBe(false);
    expect(await verifyUploadAuth(basic('ivy', ''))).toBe(false);
    expect(await verifyUploadAuth(basic('nobody', key))).toBe(false);
    expect(await verifyUploadAuth('Basic !!!')).toBe(false);
    expect(await verifyUploadAuth('Basic ' + Buffer.from('nocolon').toString('base64'))).toBe(false);
    expect(await verifyUploadAuth('Bearer ' + key)).toBe(false);
    expect(await verifyUploadAuth(null)).toBe(false);
    updateAccount(db, findByUsername(db, 'ivy')!.id, { status: 'disabled' });
    expect(await verifyUploadAuth(basic('ivy', key))).toBe(false);
  });

  it('every role can upload with its own key, and only with its own username', async () => {
    const db = getSharedDb();
    createAccount(db, { username: 'sam', role: 'user' });
    createAccount(db, { username: 'amy', role: 'admin' });
    const samKey = setKey('sam');
    const amyKey = setKey('amy');
    expect(await verifyUploadAuth(basic('amy', amyKey))).toBe(true);
    expect(await verifyUploadAuth(basic('sam', samKey))).toBe(true);
    expect(await verifyUploadAuth(basic('ivy', samKey))).toBe(false);
    expect(await verifyUploadAuth(basic('sam', key))).toBe(false);
    renameAccount(db, findByUsername(db, 'sam')!.id, 'sam2');
    expect(await verifyUploadAuth(basic('sam', samKey))).toBe(true);
    updateAccount(db, findByUsername(db, 'sam2')!.id, { status: 'disabled' });
    expect(await verifyUploadAuth(basic('sam2', samKey))).toBe(false);
  });

  it('an account with no key set accepts nothing', async () => {
    const db = getSharedDb();
    updateAccount(db, findByUsername(db, 'ivy')!.id, { uploadKeyHash: null });
    expect(await verifyUploadAuth(basic('ivy', ''))).toBe(false);
    expect(await verifyUploadAuth(basic('ivy', 'x'))).toBe(false);
  });

  it('the admin password no longer works', async () => {
    process.env.ADMIN_PASSWORD_HASH = hashPassword('sign-in-pw');
    expect(await verifyUploadAuth(basic('ivy', 'sign-in-pw'))).toBe(false);
    delete process.env.ADMIN_PASSWORD_HASH;
  });

  it('regenerating invalidates the old key', async () => {
    const fresh = setKey('ivy');
    expect(await verifyUploadAuth(basic('ivy', key))).toBe(false);
    expect(await verifyUploadAuth(basic('ivy', fresh))).toBe(true);
  });
});
