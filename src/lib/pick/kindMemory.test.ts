import { describe, it, expect } from 'vitest';
import { serializeChoice } from '#lib/rememberedChoice.ts';
import { KIND_TTL_MS, resolveKind } from './kindMemory';

const now = 1_800_000_000_000;
const ago = (min: number, value = 'brewer') => serializeChoice(value, now - min * 60_000);
const kind = (q: string, stored: string | null) => resolveKind(new URLSearchParams(q), stored, now);

describe('resolveKind', () => {
  it('a bare URL follows the stored kind for an hour', () => {
    expect(KIND_TTL_MS).toBe(3_600_000);
    expect(kind('', ago(59))).toBe('brewer');
    expect(kind('game=wheel', ago(59))).toBe('brewer');
    expect(kind('', ago(61))).toBe('coffee');
    expect(kind('', null)).toBe('coffee');
  });
  it('pick= wins', () => {
    expect(kind('pick=BREWER', null)).toBe('brewer');
    expect(kind('pick=coffee', ago(1))).toBe('coffee');
    expect(kind('pick=brewer&c=12', null)).toBe('brewer');
    expect(kind('pick=tea', ago(1))).toBe('brewer');
  });
  it('a coffee link never reads the memory', () => {
    for (const q of ['c=12', 'roll=4', 'rules=default', 'profile=X', 'coffees=custom', 'select=X']) expect(kind(q, ago(1))).toBe('coffee');
  });
  it('bad stored values give coffee', () => {
    for (const bad of ['', 'brewer', 'null', '{}', '{"value":"brewer"}', ago(1, 'tea'), ago(-5)]) expect(kind('', bad)).toBe('coffee');
  });
});
