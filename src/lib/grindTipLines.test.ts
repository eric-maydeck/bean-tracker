import { describe, expect, it } from 'vitest';
import { grindTipLines } from './grindTipLines';

describe('grindTipLines', () => {
  it('puts the grinder and its burr set on their own lines, and keeps the other parts', () => {
    expect(grindTipLines('Finest grind · ZP6, Example 64', ['ZP6'])).toEqual(['Finest grind', 'ZP6', 'Example 64']);
    expect(grindTipLines('Grind · ZP6, Example 64 · Filter', ['ZP6'])).toEqual(['Grind', 'ZP6', 'Example 64', 'Filter']);
  });
  it('splits only after the grinder name, commas in either name and all', () => {
    expect(grindTipLines('Mill, Pro, Example 64', ['Mill', 'Mill, Pro'])).toEqual(['Mill, Pro', 'Example 64']);
    expect(grindTipLines('ZP6, Cast, Steel', ['ZP6'])).toEqual(['ZP6', 'Cast, Steel']);
  });
  it('names stock burrs', () => expect(grindTipLines('ZP6 stock burrs', ['ZP6'])).toEqual(['ZP6', 'Stock burrs']));
  it('leaves a label with no burr set as it was', () => {
    for (const label of ['ZP6', 'Mill, Pro', 'Finest grind · ZP6', '5.5 · Mill, Pro', 'Heaviest dose']) expect(grindTipLines(label, ['ZP6', 'Mill', 'Mill, Pro'])).toBe(label);
  });
});
