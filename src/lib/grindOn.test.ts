import { describe, it, expect } from 'vitest';
import { burrLabel, onBurrs } from './grindOn';

describe('burrLabel', () => {
  it('names the set, or stock burrs', () => {
    expect(burrLabel('ZP6', 'A')).toBe('ZP6, A');
    expect(burrLabel('ZP6', null)).toBe('ZP6 stock burrs');
  });
});

describe('onBurrs', () => {
  const gear = { grinder: 'ZP6', burrs: 'A' };
  it('is the same grinder on the same one set', () => {
    expect(onBurrs({ grinder: 'ZP6', burrs: ['A'] }, gear)).toBe(true);
    expect(onBurrs({ grinder: 'ZP6', burrs: ['B'] }, gear)).toBe(false);
    expect(onBurrs({ grinder: 'ZP6', burrs: [] }, { grinder: 'ZP6', burrs: null })).toBe(true);
    expect(onBurrs({ grinder: 'ZP6', burrs: ['A', 'B'] }, gear)).toBe(false);
    expect(onBurrs({ grinder: 'EG-1', burrs: ['A'] }, gear)).toBe(false);
    expect(onBurrs({ grinder: null }, { grinder: null })).toBe(false);
    expect(onBurrs({ grinder: 'ZP6' }, { grinder: 'ZP6' })).toBe(true);
  });
});
