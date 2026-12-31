import { describe, it, expect } from 'vitest';
import { DEFAULT_ROAST_LEVELS } from './roastLevels';
import { afterFailedFill, suggestRest, canReplaceRest, fieldsChanged, formLevelOptions, pickedRoast, type RestHistoryRow } from './coffeeFormFill';

describe('afterFailedFill', () => {
  it('reverts to the last successfully filled URL and offers the tried one', () => {
    expect(afterFailedFill('https://b.coffee/p', 'https://a.coffee/p', 'https://saved.coffee/p')).toEqual({
      revertTo: 'https://a.coffee/p',
      offer: 'https://b.coffee/p'
    });
  });

  it("without a successful fill, reverts to the coffee's value, else empty", () => {
    expect(afterFailedFill('https://b.coffee/p', null, 'https://saved.coffee/p').revertTo).toBe('https://saved.coffee/p');
    expect(afterFailedFill('https://b.coffee/p', null, '')).toEqual({ revertTo: '', offer: 'https://b.coffee/p' });
  });

  it('offers nothing when the tried URL is what the field goes back to', () => {
    expect(afterFailedFill('https://saved.coffee/p', null, 'https://saved.coffee/p')).toEqual({
      revertTo: 'https://saved.coffee/p',
      offer: null
    });
  });
});

const r = (id: number, roaster: string, roast_level: string | null, low: number | null, high: number | null): RestHistoryRow => ({
  id, roaster, roast_degrees: DEFAULT_ROAST_LEVELS.find((l) => l.roast_level === roast_level)?.degrees_of_roast ?? null,
  rest_days_low: low, rest_days_high: high
});
const at = (name: string) => ({ name, degrees: DEFAULT_ROAST_LEVELS.find((l) => l.roast_level === name)!.degrees_of_roast });

describe('suggestRest', () => {
  it("takes the most common complete pair among this roaster's coffees at this level", () => {
    const history = [
      r(1, 'XLIII', 'Hyperlight', 180, 365), r(2, 'XLIII', 'Hyperlight', 180, 365), r(3, 'XLIII', 'Hyperlight', 180, 365),
      r(4, 'XLIII', 'Hyperlight', 70, 365), r(5, 'XLIII', 'Hyperlight', 70, 365), r(6, 'XLIII', 'Hyperlight', null, 365),
      r(7, 'XLIII', 'Ultralight', 30, 60), r(8, 'Sey', 'Hyperlight', 30, 60)
    ];
    expect(suggestRest('XLIII', at('Hyperlight'), history)).toEqual({
      low: 180, high: 365, note: 'Typical rest for XLIII Hyperlight coffees: 180 to 365 days (based on 3 of your 6).'
    });
  });

  it('says "based on your N" when they all agree', () => {
    const history = [r(1, 'Sey', 'Nordic', 21, 60), r(2, 'Sey', 'Nordic', 21, 60)];
    expect(suggestRest('Sey', at('Nordic'), history)?.note).toBe('Typical rest for Sey Nordic coffees: 21 to 60 days (based on your 2).');
  });

  it('breaks a tie with the newest coffee (highest id)', () => {
    expect(suggestRest('H&S', at('Ultralight'), [r(1, 'H&S', 'Ultralight', 30, 90), r(2, 'H&S', 'Ultralight', 45, 120)])).toMatchObject({ low: 45, high: 120 });
    expect(suggestRest('H&S', at('Ultralight'), [r(3, 'H&S', 'Ultralight', 30, 90), r(2, 'H&S', 'Ultralight', 45, 120)])).toMatchObject({ low: 30, high: 90 });
  });

  it('falls back to the default for the beans number, whatever the level is called', () => {
    const by = (degrees: number) => suggestRest(null, { name: 'Anything', degrees }, []);
    expect([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5].map((d) => by(d) && [by(d)!.low, by(d)!.high])).toEqual([
      null, [70, 365], [42, 150], [28, 120], [28, 90], [14, 60], null, null, null, null, null
    ]);
    expect(suggestRest('Newcomer', at('Ultralight'), [])).toEqual({ low: 42, high: 150, note: 'Typical rest for Ultralight coffees: 42 to 150 days.' });
    expect(suggestRest('XLIII', at('Ultralight'), [r(1, 'XLIII', 'Ultralight', null, null)])?.note).toBe('Typical rest for Ultralight coffees: 42 to 150 days.');
  });

  it('compares history by number, so a renamed level still matches', () => {
    expect(suggestRest('Sey', { name: 'Northern', degrees: 2 }, [r(1, 'Sey', 'Nordic', 21, 60)])?.note)
      .toBe('Typical rest for Sey Northern coffees: 21 to 60 days (based on your 1).');
  });

  it('returns null without a roast level, or for a level with no default and no history', () => {
    expect(suggestRest('Sey', null, [])).toBeNull();
    expect(suggestRest('Sey', at('Medium'), [])).toBeNull();
  });
});

describe('canReplaceRest', () => {
  it('fills when both are empty', () => expect(canReplaceRest('', '', null)).toBe(true));
  it('replaces its own untouched previous suggestion', () => expect(canReplaceRest('42', '150', { low: 42, high: 150 })).toBe(true));
  it('never touches typed or saved values, even one of the two', () => {
    expect(canReplaceRest('14', '60', null)).toBe(false);
    expect(canReplaceRest('42', '160', { low: 42, high: 150 })).toBe(false);
    expect(canReplaceRest('', '60', null)).toBe(false);
  });
});

describe('fieldsChanged', () => {
  it('is false for an identical snapshot', () => {
    expect(fieldsChanged({ roaster: 'XLIII', coffee_name: 'X' }, { roaster: 'XLIII', coffee_name: 'X' })).toBe(false);
  });
  it('is true when a value differs', () => {
    expect(fieldsChanged({ roaster: 'XLIII' }, { roaster: 'Shoebox' })).toBe(true);
  });
  it('is true when a field appears or disappears (e.g. a checkbox toggling)', () => {
    expect(fieldsChanged({ roaster: 'XLIII', decaf: 'on' }, { roaster: 'XLIII' })).toBe(true);
    expect(fieldsChanged({ roaster: 'XLIII' }, { roaster: 'XLIII', decaf: 'on' })).toBe(true);
  });
  it('is true when "Set as roaster default" is marked (its hidden field appears)', () => {
    const baseline = { roaster: 'Norml', image_url: 'https://img.example/logo.png' };
    expect(fieldsChanged({ ...baseline, set_roaster_default: '1' }, baseline)).toBe(true);
  });
});

describe('formLevelOptions / pickedRoast (#349)', () => {
  const whole = DEFAULT_ROAST_LEVELS.filter((l) => Number.isInteger(l.degrees_of_roast));
  const names = (o: { roast_level: string }[]) => o.map((l) => l.roast_level);

  it("adds the coffee's own kept half step in step order, and nothing for an offered level", () => {
    expect(names(formLevelOptions(whole, 'Nordic Light', 1.5))).toEqual(
      ['Green', 'Ultralight', 'Nordic Light', 'Nordic', 'Light/Medium', 'Medium', 'Dark']);
    expect(formLevelOptions(whole, 'Medium', 4)).toBe(whole);
    expect(formLevelOptions(whole, null, null)).toBe(whole);
  });

  it('keeps the exact number while the level is unchanged, else takes the picked step', () => {
    const rounded = { roast_degrees: 1.5, roast_shown: 2 }; // a coffee, or a clone's prefill, under `up`
    expect(pickedRoast(whole, 'Nordic', rounded)).toEqual({ name: 'Nordic', degrees: 1.5 });
    expect(pickedRoast(whole, 'Medium', rounded)).toEqual({ name: 'Medium', degrees: 4 });
    expect(pickedRoast(whole, 'Nordic', null)).toEqual({ name: 'Nordic', degrees: 2 });
    expect(pickedRoast(whole, '', rounded)).toBeNull();
  });
});
