import { describe, it, expect } from 'vitest';
import { DEFAULT_ROAST_LEVELS, shownStep, checkedSteps, nameErrors, roastParam, parseRoastParam, type HalfSteps, type RoastNames } from './roastLevels';

const STEPS = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5];
const defaults = () => new Map(DEFAULT_ROAST_LEVELS.map((r) => [r.degrees_of_roast, r.roast_level]));
const rows = (half: HalfSteps, names = defaults()): RoastNames =>
  STEPS.map((degrees) => ({ degrees, shown: shownStep(degrees, half), name: names.get(shownStep(degrees, half))! }));

describe('steps', () => {
  it('has the 11 defaults in order', () => {
    expect(DEFAULT_ROAST_LEVELS.map((r) => r.degrees_of_roast)).toEqual(STEPS);
  });

  it('shows each number by mode', () => {
    expect(STEPS.map((s) => shownStep(s, 'on'))).toEqual(STEPS);
    expect(STEPS.map((s) => shownStep(s, 'keep'))).toEqual(STEPS);
    expect(STEPS.map((s) => shownStep(s, 'up'))).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
    expect(STEPS.map((s) => shownStep(s, 'down'))).toEqual([0, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5]);
  });

  it('checks the names a mode shows', () => {
    expect(checkedSteps('on')).toEqual(STEPS);
    expect(checkedSteps('keep')).toEqual(STEPS);
    expect(checkedSteps('up')).toEqual([0, 1, 2, 3, 4, 5]);
    expect(checkedSteps('down')).toEqual([0, 1, 2, 3, 4, 5]);
  });
});

describe('nameErrors', () => {
  const errors = (edits: [number, string][], half: HalfSteps = 'on') => [...nameErrors(new Map([...defaults(), ...edits]), half).keys()];
  it('a name of only hyphens and spaces is no name: the page fill would match it anywhere', () => {
    expect(errors([[2, '-'], [3, ' - -']])).toEqual([2, 3]);
  });

  it('accepts the defaults', () => {
    expect(errors([])).toEqual([]);
  });

  it('flags empty and over 30 characters', () => {
    expect(errors([[2, '   ']])).toEqual([2]);
    expect(errors([[2, 'x'.repeat(31)]])).toEqual([2]);
    expect(errors([[2, ` ${'x'.repeat(30)} `]])).toEqual([]);
  });

  it('flags both sides of a clash, ignoring case', () => {
    expect(errors([[2, 'light']])).toEqual([2, 2.5]);
  });

  it('leaves hidden names alone while rounding', () => {
    expect(errors([[2, 'Light']], 'up')).toEqual([]);
    expect(errors([[2, 'Light']], 'down')).toEqual([]);
    expect(errors([[2, 'Light']], 'keep')).toEqual([2, 2.5]);
  });
});

describe('parseRoastParam', () => {
  it('takes a number or a name and gives the shown step', () => {
    expect(parseRoastParam('2.5', rows('on'))).toBe('2.5');
    expect(parseRoastParam('2.5', rows('up'))).toBe('3');
    expect(parseRoastParam('nordic', rows('on'))).toBe('2');
    expect(roastParam(2)).toBe('2');
  });

  it('knows the own name and the default one', () => {
    const scandi = rows('on', new Map([...defaults(), [2, 'Scandi']]));
    expect(parseRoastParam('Scandi', scandi)).toBe('2');
    expect(parseRoastParam('Nordic', scandi)).toBe('2');
  });

  it('prefers the own name over the default one', () => {
    const moved = rows('on', new Map([...defaults(), [1, 'Nordic'], [2, 'Scandi']]));
    expect(parseRoastParam('Nordic', moved)).toBe('1');
  });

  it('gives null for anything else', () => {
    for (const raw of ['Burnt', '2.3', '7', '']) expect(parseRoastParam(raw, rows('on'))).toBeNull();
  });
});
