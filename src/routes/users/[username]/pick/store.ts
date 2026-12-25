import { parseBrewerRules, type BrewerRules } from '#lib/pick/brewers.ts';
import { parseRules } from '#lib/pick/rules.ts';
import { parseProfiles } from '#lib/pick/profiles.ts';
import { freshToday, todayFor } from '#lib/pick/today.ts';
import type { GameRules, Kind, PickRules, PickToday } from '#lib/pick/types.ts';

const read = (key: string): unknown => {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
};
const write = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore: storage may be blocked; the game still works for this visit
  }
};

const put = async (home: string, key: string, value: unknown) => {
  const res = await fetch(`${home}/api/pick`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key, value }), keepalive: true });
  if (!res.ok) throw new Error(`Save failed (${res.status})`);
};

/** The page's stored values for one kind (the server's, so only the owner's). */
export interface KindData { rulesLast: unknown; profiles: unknown; savedRules?: unknown; todayState: unknown; selectedProfile: unknown }

/** `Unset` is what `loadRules` gives when nothing is stored: brewer defaults depend on the list's size (`brewerDefaults`). */
export interface PickStore<R extends GameRules, Unset = null> {
  loadRules(): R | Unset;
  saveRules(r: R): Promise<void>;
  loadToday(date: string): PickToday;
  saveToday(t: PickToday): void;
  /** Send the pending admin write now (leaving the page, Brew). */
  flushToday(): void;
  loadProfiles(): Record<string, R>;
  saveProfiles(profiles: Record<string, R>): Promise<void>;
  /** A raw value: `restoreSelected` decides whether it still holds. */
  loadSelected(): unknown;
  saveSelected(name: string): Promise<void>;
  // Custom lists (#137): everything lives in this browser for everyone (admin too); the site keys and /api/pick are never touched.
  /** null: never set, so custom mode follows the kind's custom defaults for the list's size. */
  loadCustomRules(): R | null;
  saveCustomRules(r: R): void;
  loadCustomToday(date: string): PickToday;
  saveCustomToday(t: PickToday): void;
  loadList(): string[];
  saveList(names: string[]): void;
}

interface Options { admin: boolean; home: string; data: KindData }

/** One kind's saved state. Admins use the server, visitors the browser. Loads never throw. */
export function createPickStore(o: Options & { kind: 'coffee' }): PickStore<PickRules, never>;
export function createPickStore(o: Options & { kind: 'brewer' }): PickStore<BrewerRules>;
export function createPickStore({ kind, admin, home, data }: Options & { kind: Kind }): PickStore<GameRules> {
  const coffee = kind === 'coffee';
  const prefix = coffee ? 'pick.' : 'pick.brewer.';
  const key = (name: string) => prefix + name;
  const parse: (raw: unknown) => GameRules = coffee ? parseRules : parseBrewerRules;

  // What this store sent to the server, newer than the page's data (as JSON, so later edits to the object don't reach it).
  const sent = new Map<string, string>();
  const keep = (name: string, value: unknown) => void sent.set(name, JSON.stringify(value));
  const get = (name: string, server: unknown): unknown => {
    if (!admin) return read(key(name));
    const s = sent.get(name);
    return s === undefined ? server : JSON.parse(s);
  };
  const save = async (name: string, value: unknown) => {
    if (!admin) return write(key(name), value);
    keep(name, value);
    await put(home, key(name), value);
  };
  const todayFrom = (raw: () => unknown, date: string): PickToday => {
    try {
      return todayFor(raw(), date);
    } catch {
      return freshToday(date);
    }
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: PickToday | undefined;
  const flushToday = () => {
    clearTimeout(timer);
    if (!pending) return;
    const t = pending;
    pending = undefined;
    put(home, key('today'), t).catch(() => {});
  };

  return {
    loadRules() {
      const raw = get('rules.last', data.rulesLast);
      return !coffee && raw == null ? null : parse(raw);
    },
    saveRules: (r) => save('rules.last', r),
    loadToday: (date) => todayFrom(() => get('today', data.todayState), date),
    /** Admins: debounced 300ms PUT. Visitors: localStorage at once. */
    saveToday(t) {
      if (!admin) return write(key('today'), t);
      keep('today', t);
      pending = t;
      clearTimeout(timer);
      timer = setTimeout(flushToday, 300);
    },
    flushToday,
    /** Named rule profiles. The old single saved coffee copy shows up as a profile named "Saved" until profiles are first saved. */
    loadProfiles() {
      const raw = get('profiles', data.profiles);
      const found = parseProfiles(raw, coffee ? get('rules.saved', data.savedRules) : null);
      // parseProfiles checks the names but reads coffee rules: brewer rules are read again from the stored value.
      return coffee ? found : Object.fromEntries(Object.keys(found).map((n) => [n, parse((raw as Record<string, unknown>)[n])]));
    },
    /** Writes the whole map; rejects when the server refuses, and then nothing is remembered. */
    async saveProfiles(profiles) {
      if (!admin) return write(key('profiles'), profiles);
      await put(home, key('profiles'), profiles);
      keep('profiles', profiles);
    },
    loadSelected: () => get('profile.selected', data.selectedProfile),
    saveSelected: (name) => save('profile.selected', name),
    loadCustomRules() {
      const r = read(key('custom.rules'));
      return r === null ? null : parse(r);
    },
    saveCustomRules: (r) => write(key('custom.rules'), r),
    loadCustomToday: (date) => todayFrom(() => read(key('custom.today')), date),
    saveCustomToday: (t) => write(key('custom.today'), t),
    loadList() {
      const v = read(key('custom.list'));
      return Array.isArray(v) ? v.filter((n): n is string => typeof n === 'string') : [];
    },
    saveList: (names) => write(key('custom.list'), names)
  };
}
