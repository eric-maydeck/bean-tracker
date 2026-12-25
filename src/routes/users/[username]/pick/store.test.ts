import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_RULES } from '#lib/pick/rules.ts';
import { freshToday } from '#lib/pick/today.ts';
import { BREWER_DEFAULTS } from '#lib/pick/brewers.ts';
import { createPickStore, type KindData } from './store';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const data = (d: Partial<KindData> = {}): KindData => ({ rulesLast: null, profiles: null, todayState: null, selectedProfile: null, ...d });
const coffee = (admin: boolean, d?: Partial<KindData>) => createPickStore({ kind: 'coffee', admin, home: '', data: data(d) });
const brewer = (admin: boolean, d?: Partial<KindData>) => createPickStore({ kind: 'brewer', admin, home: '', data: data(d) });
const sentKeys = (f: ReturnType<typeof vi.fn>) => (f.mock.calls as unknown as [string, { body: string }][]).map((c) => JSON.parse(c[1].body).key);

describe('pick store', () => {
  it('survives a localStorage that throws', () => {
    const boom = () => { throw new Error('blocked'); };
    vi.stubGlobal('localStorage', { getItem: boom, setItem: boom });
    expect(coffee(false).loadToday('2026-11-18')).toEqual(freshToday('2026-11-18'));
    expect(() => coffee(false).saveToday(freshToday('2026-11-18'))).not.toThrow();
    expect(coffee(false).loadRules()).toEqual(DEFAULT_RULES);
  });

  it('falls back to defaults on garbage from the server', () => {
    expect(coffee(true, { rulesLast: 'garbage' }).loadRules()).toEqual(DEFAULT_RULES);
    expect(coffee(true).loadRules()).toEqual(DEFAULT_RULES);
  });

  it('saveProfiles rejects when the server says no', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 401 })));
    await expect(coffee(true).saveProfiles({ A: DEFAULT_RULES })).rejects.toThrow();
  });

  it('loadProfiles: admin migrates the old saved copy; a blocked localStorage gives none', () => {
    expect(coffee(true, { savedRules: { sort: 'name' } }).loadProfiles().Saved.sort).toBe('name');
    const boom = () => { throw new Error('blocked'); };
    vi.stubGlobal('localStorage', { getItem: boom, setItem: boom });
    expect(coffee(false).loadProfiles()).toEqual({});
    expect(() => coffee(false).saveProfiles({})).not.toThrow();
  });

  it('the selected profile: admin through the server, visitor through localStorage, never throws', async () => {
    const mem = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) });
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    expect(coffee(true, { selectedProfile: 'Mine' }).loadSelected()).toBe('Mine');
    expect(coffee(false, { selectedProfile: 'ignored' }).loadSelected()).toBeNull();
    await coffee(false).saveSelected('Mine');
    expect(coffee(false).loadSelected()).toBe('Mine');
    expect(fetchMock).not.toHaveBeenCalled();
    await coffee(true).saveSelected('Other');
    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body)).toEqual({ key: 'pick.profile.selected', value: 'Other' });
    const boom = () => { throw new Error('blocked'); };
    vi.stubGlobal('localStorage', { getItem: boom, setItem: boom });
    expect(coffee(false).loadSelected()).toBeNull();
    await expect(coffee(false).saveSelected('x')).resolves.toBeUndefined();
  });

  it('custom mode keeps to its own keys, never the site keys or the server', () => {
    const mem = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    coffee(true).saveList(['A', 'B']);
    coffee(true).saveCustomRules({ ...DEFAULT_RULES, sort: 'name' });
    coffee(true).saveCustomToday({ ...freshToday('2026-11-19'), out: [-5] });
    expect(coffee(true).loadList()).toEqual(['A', 'B']);
    expect(coffee(true).loadCustomRules()?.sort).toBe('name');
    expect(coffee(true).loadCustomToday('2026-11-19').out).toEqual([-5]);
    expect(coffee(true).loadCustomToday('2026-11-20').out).toEqual([]);
    expect([...mem.keys()].sort()).toEqual(['pick.custom.list', 'pick.custom.rules', 'pick.custom.today']);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('corrupt or blocked custom values fall back to defaults', () => {
    vi.stubGlobal('localStorage', { getItem: () => '{nope', setItem: () => {} });
    expect(coffee(true).loadList()).toEqual([]);
    expect(coffee(true).loadCustomRules()).toBeNull(); // unreadable = never set: the size-based defaults apply
    expect(coffee(true).loadCustomToday('2026-11-19')).toEqual(freshToday('2026-11-19'));
    vi.stubGlobal('localStorage', { getItem: () => '{"a":1}', setItem: () => { throw new Error('x'); } });
    expect(coffee(true).loadList()).toEqual([]);
    expect(() => coffee(true).saveList(['x'])).not.toThrow();
  });

  it('a load after a save returns the saved value, not the page data', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })));
    const s = coffee(true, { rulesLast: { sort: 'name' }, profiles: {}, selectedProfile: 'Old' });
    const rules = { ...DEFAULT_RULES, sort: 'urgency-asc' as const };
    await s.saveRules(rules);
    await s.saveProfiles({ New: rules });
    await s.saveSelected('New');
    s.saveToday({ ...freshToday('2026-11-19'), out: [3] });
    expect(s.loadRules()).toEqual(rules);
    expect(s.loadProfiles()).toEqual({ New: rules });
    expect(s.loadSelected()).toBe('New');
    expect(s.loadToday('2026-11-19').out).toEqual([3]);
    s.flushToday();
  });

  it('a refused profiles save is not remembered', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 401 })));
    const s = coffee(true, { profiles: { Old: DEFAULT_RULES } });
    await expect(s.saveProfiles({ New: DEFAULT_RULES })).rejects.toThrow();
    expect(Object.keys(s.loadProfiles())).toEqual(['Old']);
  });

  it('two kinds saving within 300ms both reach the server', () => {
    vi.useFakeTimers();
    const f = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', f);
    coffee(true).saveToday(freshToday('2026-11-19'));
    vi.advanceTimersByTime(100);
    brewer(true).saveToday(freshToday('2026-11-19'));
    vi.advanceTimersByTime(300);
    expect(sentKeys(f)).toEqual(['pick.today', 'pick.brewer.today']);
  });

  it('flushToday sends only its own pending write', () => {
    vi.useFakeTimers();
    const f = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', f);
    const c = coffee(true);
    const b = brewer(true);
    c.saveToday(freshToday('2026-11-19'));
    b.saveToday(freshToday('2026-11-19'));
    b.flushToday();
    expect(sentKeys(f)).toEqual(['pick.brewer.today']);
    c.flushToday();
    expect(sentKeys(f)).toEqual(['pick.brewer.today', 'pick.today']);
  });

  it('brewer and coffee lists do not share localStorage keys', async () => {
    const mem = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) });
    const day = freshToday('2026-11-19');
    const c = coffee(false);
    c.saveList(['A']); c.saveCustomRules(DEFAULT_RULES); c.saveCustomToday(day); c.saveToday(day);
    await c.saveRules(DEFAULT_RULES); await c.saveProfiles({}); await c.saveSelected('x');
    const b = brewer(false);
    b.saveList(['B']); b.saveCustomRules(BREWER_DEFAULTS); b.saveCustomToday(day); b.saveToday(day);
    await b.saveRules(BREWER_DEFAULTS); await b.saveProfiles({}); await b.saveSelected('y');
    const names = ['custom.list', 'custom.rules', 'custom.today', 'profile.selected', 'profiles', 'rules.last', 'today'];
    expect([...mem.keys()].sort()).toEqual([...names.map((n) => `pick.${n}`), ...names.map((n) => `pick.brewer.${n}`)].sort());
    expect(c.loadList()).toEqual(['A']);
    expect(b.loadList()).toEqual(['B']);
  });

  it('brewer rules: null when nothing is stored, else read as brewer rules, profiles included', () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
    expect(brewer(true).loadRules()).toBeNull();
    expect(brewer(false).loadRules()).toBeNull();
    expect(brewer(false).loadCustomRules()).toBeNull();
    expect(brewer(true, { rulesLast: 'garbage' }).loadRules()).toEqual(BREWER_DEFAULTS);
    const s = brewer(true, { profiles: { Mine: { mode: 'specific', specific: [-1] }, ' bad ': {} }, savedRules: { sort: 'name' } });
    expect(s.loadProfiles()).toEqual({ Mine: { ...BREWER_DEFAULTS, mode: 'specific', specific: [-1] } });
    expect(brewer(true, { savedRules: { sort: 'name' } }).loadProfiles()).toEqual({});
  });
});
