import { describe, it, expect } from 'vitest';
import { burrLabel, grinderLabel, onBurrs } from './grindOn';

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

describe('grinderLabel', () => {
  const gear = { grinder: 'ZP6', burrs: 'A' };
  it('names the burrs of a brew on the picked grinder but other ones, even before grindOn splits', () => {
    expect(grinderLabel({ grinder: 'ZP6', grindOn: 'ZP6', burrs: [] }, gear)).toBe('ZP6 stock burrs');
    expect(grinderLabel({ grinder: 'ZP6', grindOn: 'ZP6', burrs: ['B'] }, gear)).toBe('ZP6, B');
  });
  it('is otherwise the grind name, else the grinder', () => {
    expect(grinderLabel({ grinder: 'ZP6', grindOn: 'ZP6, A', burrs: ['A'] }, gear)).toBe('ZP6, A');
    expect(grinderLabel({ grinder: 'ZP6', grindOn: null, burrs: ['A', 'B'] }, gear)).toBe('ZP6');
    expect(grinderLabel({ grinder: 'EG-1', grindOn: 'EG-1, B', burrs: ['B'] }, gear)).toBe('EG-1, B');
    expect(grinderLabel({ grinder: 'ZP6' }, { grinder: 'ZP6' })).toBe('ZP6'); // no sets
    expect(grinderLabel({ grinder: null }, { grinder: null })).toBeNull();
  });
});
