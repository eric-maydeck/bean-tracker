import { describe, it, expect, beforeEach } from 'vitest';
import { createDb } from './db';
import { getUserKv } from './userKv';
import { savePickRules } from './copyPick';
import { DEFAULT_RULES } from '#lib/pick/rules.ts';

const rules = { ...DEFAULT_RULES, sort: 'name', excluded: [1, 2], critSuccessOn: true, critSuccessMode: 'specific', critSuccess: [3], critFailMode: 'specific', critFail: [4] };
let db: ReturnType<typeof createDb>;
beforeEach(() => {
  db = createDb(':memory:');
});
const stored = () => getUserKv(db, 'admin', 'pick.profiles') as Record<string, unknown>;

describe('savePickRules', () => {
  it('drops coffee-specific parts', () => {
    expect(savePickRules(db, rules, 'Mine', false)).toEqual({ ok: true, name: 'Mine' });
    expect(stored().Mine).toEqual({ ...DEFAULT_RULES, sort: 'name', critSuccessOn: true, excluded: [], critSuccessMode: 'spot', critSuccess: [], critFailMode: 'spot', critFail: [] });
  });

  it('asks before replacing', () => {
    savePickRules(db, rules, 'Mine', false);
    expect(savePickRules(db, { ...rules, sort: 'category' }, 'Mine', false)).toEqual({ conflict: { kind: 'pick', name: 'Mine' } });
    expect((stored().Mine as { sort: string }).sort).toBe('name');
    expect(savePickRules(db, { ...rules, sort: 'category' }, 'Mine', true)).toEqual({ ok: true, name: 'Mine' });
    expect((stored().Mine as { sort: string }).sort).toBe('category');
  });

  it('rejects a bad name and bad rules', () => {
    expect(savePickRules(db, rules, '  ', false)).toHaveProperty('error');
    expect(savePickRules(db, {}, 'Mine', false)).toEqual({ error: 'Bad rules' });
    expect(savePickRules(db, 'x', 'Mine', false)).toEqual({ error: 'Bad rules' });
    expect(stored()).toBeNull();
  });
});
