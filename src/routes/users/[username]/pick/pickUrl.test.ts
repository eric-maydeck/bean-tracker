import { describe, it, expect } from 'vitest';
import { BREWER_DEFAULTS, parseBrewerRules } from '#lib/pick/brewers.ts';
import { DEFAULT_RULES } from '#lib/pick/rules.ts';
import { decodeRulesLink, encodeRulesLink, MAX_RULES_CODE, pickHref, pickParams, parseDefaultRules, parseRulesCode, parseGame, parseProfile, parseSelect, parseCoffees, parseRoll, parseCoffeeParam, parseCrit, parseName, parseKind, parseBrewers, parseBrewerKey, parseHeld, shareHref } from './pickUrl';
import { resolveKind } from '#lib/pick/kindMemory.ts';
import { serializeChoice } from '#lib/rememberedChoice.ts';

const p = (q: string) => new URLSearchParams(q);

describe('pick params', () => {
  it('game', () => {
    expect(parseGame(p('game=d20'))).toBe('d20');
    expect(parseGame(p('game=wheel'))).toBe('wheel');
    expect(parseGame(p('game=Wheel'))).toBe('wheel');
    expect(parseGame(p('game=bogus'))).toBeUndefined();
    expect(parseGame(p(''))).toBeUndefined();
    expect(pickParams({ game: 'd20' }).toString()).toBe('game=d20');
    expect(pickParams({ game: 'wheel' }).toString()).toBe('game=wheel');
    expect(pickParams({}).toString()).toBe('');
    expect(pickHref()).toBe('/pick');
    expect(pickHref(pickParams({}))).toBe('/pick');
    expect(pickHref(pickParams({ game: 'd20' }))).toBe('/pick?game=d20');
  });
  it('profile: trimmed, case kept, empty or too long ignored', () => {
    expect(parseProfile(p('profile=Morning'))).toBe('Morning');
    expect(parseProfile(p('profile=%20Morning%20'))).toBe('Morning');
    expect(parseProfile(p('profile=Dark+Roast+%26+Co'))).toBe('Dark Roast & Co');
    expect(parseProfile(p('profile='))).toBeUndefined();
    expect(parseProfile(p('profile=%20%20'))).toBeUndefined();
    expect(parseProfile(p('profile=' + 'a'.repeat(61)))).toBeUndefined();
    expect(parseProfile(p('profile=' + 'a'.repeat(60)))).toBe('a'.repeat(60));
    expect(parseProfile(p(''))).toBeUndefined();
    expect(pickParams({ game: 'd20', profile: 'Dark & Co' }).toString()).toBe('game=d20&profile=Dark+%26+Co');
    expect(pickParams({ profile: 'A' }).toString()).toBe('profile=A');
  });
  it('select: trimmed, empty or too long ignored, written by pickParams', () => {
    expect(parseSelect(p('select=Mine+(x)'))).toBe('Mine (x)');
    expect(parseSelect(p('select=%20'))).toBeUndefined();
    expect(parseSelect(p('select=' + 'a'.repeat(61)))).toBeUndefined();
    expect(pickParams({ select: 'A B' }).toString()).toBe('select=A+B');
  });
  it('rules=default: only that value, a profile wins', () => {
    expect(parseDefaultRules(p('rules=default'))).toBe(true);
    expect(parseDefaultRules(p('rules=DEFAULT'))).toBe(true);
    expect(parseDefaultRules(p('rules=other'))).toBe(false);
    expect(parseDefaultRules(p(''))).toBe(false);
    expect(pickParams({ game: 'd20', defaultRules: true }).toString()).toBe('game=d20&rules=default');
    expect(pickParams({ profile: 'A', defaultRules: true }).toString()).toBe('profile=A');
  });
  it('rules code: round trip keeps name (unicode too) and rules, stays small, and is not "default"', () => {
    const rules = { ...DEFAULT_RULES, sort: 'name' as const, critFailOn: false, excluded: [3, 9], critSuccess: [4], critSuccessMode: 'specific' as const };
    const code = encodeRulesLink('Café ☕ rules', rules)!;
    expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(code.length).toBeLessThan(400);
    expect(decodeRulesLink(code)).toEqual({ name: 'Café ☕ rules', rules });
    expect(decodeRulesLink(encodeRulesLink('A', DEFAULT_RULES)!)).toEqual({ name: 'A', rules: DEFAULT_RULES });
    expect(parseRulesCode(p(`rules=${code}`))).toBe(code);
    expect(parseRulesCode(p('rules=default'))).toBeUndefined();
    expect(parseRulesCode(p('rules=DEFAULT'))).toBeUndefined();
    expect(parseRulesCode(p('rules='))).toBeUndefined();
    expect(parseRulesCode(p('rules=a+b'))).toBeUndefined();
    expect(parseRulesCode(p(''))).toBeUndefined();
    expect(pickParams({ game: 'd20', rulesCode: code }).toString()).toBe(`game=d20&rules=${code}`);
    expect(pickParams({ rulesCode: code, defaultRules: true }).toString()).toBe(`rules=${code}`);
    expect(pickParams({ profile: 'A', rulesCode: code }).toString()).toBe('profile=A');
  });
  it('rules code: one that would be over the cap is not made', () => {
    const many = { ...DEFAULT_RULES, excluded: Array.from({ length: 600 }, (_, i) => 1000 + i) };
    expect(encodeRulesLink('A', many)).toBeNull();
    const fits = { ...DEFAULT_RULES, excluded: Array.from({ length: 20 }, (_, i) => 1000 + i) };
    expect(encodeRulesLink('A', fits)!.length).toBeLessThanOrEqual(MAX_RULES_CODE);
  });
  it('rules code: untrusted input is refused or repaired, never thrown', () => {
    const b64 = (s: string) => btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
    expect(decodeRulesLink('default')).toBeNull(); // valid base64 characters, not JSON
    expect(decodeRulesLink('!!!')).toBeNull(); // bad characters
    expect(decodeRulesLink('A')).toBeNull(); // impossible base64 length
    expect(decodeRulesLink(b64('not json'))).toBeNull();
    expect(decodeRulesLink(b64('[1]'))).toBeNull();
    expect(decodeRulesLink(b64('{"n":"A"}'))).toBeNull(); // no rules
    expect(decodeRulesLink(b64('{"r":{}}'))).toBeNull(); // no name
    expect(decodeRulesLink(b64('{"n":"  ","r":{}}'))).toBeNull();
    expect(decodeRulesLink(b64('{"n":"A","r":[]}'))).toBeNull();
    expect(decodeRulesLink(b64('{"n":"' + 'x'.repeat(41) + '","r":{}}'))).toBeNull();
    expect(decodeRulesLink('A'.repeat(MAX_RULES_CODE + 1))).toBeNull(); // oversize
    expect(parseRulesCode(p('rules=' + 'A'.repeat(MAX_RULES_CODE + 1)))).toBeUndefined();
    // invalid rule values fall back field by field to the defaults
    expect(decodeRulesLink(b64('{"n":"A","r":{"sort":"bogus","includeDecaf":true,"categories":7}}'))).toEqual({ name: 'A', rules: { ...DEFAULT_RULES, includeDecaf: true } });
    expect(decodeRulesLink(b64(String.fromCharCode(0xff, 0xfe)))).toBeNull(); // not UTF-8
  });
});

describe('coffees param', () => {
  it('only custom is explicit, case-insensitive', () => {
    expect(parseCoffees(p('coffees=custom'))).toBe('custom');
    expect(parseCoffees(p('coffees=CUSTOM'))).toBe('custom');
    expect(parseCoffees(p('coffees=site'))).toBeUndefined();
    expect(parseCoffees(p(''))).toBeUndefined();
  });
  it('written with coffees; a share path (no coffees passed) never has it', () => {
    expect(pickParams({ game: 'd20', coffees: 'custom' }).toString()).toBe('game=d20&coffees=custom');
    expect(pickParams({ defaultRules: true }).toString()).toBe('rules=default');
  });
});

describe('shared result params', () => {
  it('roll is an integer 1-20', () => {
    expect(parseRoll(p('roll=7'))).toBe(7);
    expect(parseRoll(p('roll=20'))).toBe(20);
    for (const bad of ['0', '21', '-3', '2.5', 'abc', '', '1e1']) expect(parseRoll(p(`roll=${bad}`))).toBeUndefined();
    expect(parseRoll(p(''))).toBeUndefined();
  });
  it('c is a positive integer', () => {
    expect(parseCoffeeParam(p('c=42'))).toBe(42);
    for (const bad of ['0', '-1', '1.5', 'x', '', '99999999999999999999']) expect(parseCoffeeParam(p(`c=${bad}`))).toBeUndefined();
  });
  it('name is trimmed and cut to the list name length', () => {
    expect(parseName(p('name=Blue+Bottle'))).toBe('Blue Bottle');
    expect(parseName(p('name=%20%20x%20'))).toBe('x');
    expect(parseName(p(`name=${'a'.repeat(200)}`))).toHaveLength(80);
    for (const bad of ['', '%20%20']) expect(parseName(p(`name=${bad}`))).toBeUndefined();
    expect(parseName(p(''))).toBeUndefined();
  });
  it('name rides only with coffees=custom; crit rides with it', () => {
    expect(pickParams({ game: 'd20', coffees: 'custom', roll: 4, name: 'Blue Bottle', crit: 'success' }).toString()).toBe('game=d20&coffees=custom&roll=4&name=Blue+Bottle&crit=success');
    expect(pickParams({ game: 'wheel', name: 'Blue Bottle', crit: 'fail' }).toString()).toBe('game=wheel');
  });
  it('crit is success or fail, any case', () => {
    expect(parseCrit(p('crit=success'))).toBe('success');
    expect(parseCrit(p('crit=FAIL'))).toBe('fail');
    for (const bad of ['', 'normal', '1']) expect(parseCrit(p(`crit=${bad}`))).toBeUndefined();
    expect(parseCrit(p(''))).toBeUndefined();
  });
  it('rides along; c stands alone; crit only with c', () => {
    expect(pickParams({ game: 'd20', roll: 20, c: 5, crit: 'success' }).toString()).toBe('game=d20&roll=20&c=5&crit=success');
    expect(pickParams({ game: 'wheel', c: 5 }).toString()).toBe('game=wheel&c=5');
    expect(pickParams({ game: 'wheel', coffees: 'custom', roll: 3 }).toString()).toBe('game=wheel&coffees=custom&roll=3');
    expect(pickParams({ crit: 'fail' }).toString()).toBe('');
  });
});

describe('brewer side params', () => {
  it('pick and brewers: any case, anything else ignored', () => {
    expect(parseKind(p('pick=BREWER'))).toBe('brewer');
    expect(parseKind(p('pick=coffee'))).toBe('coffee');
    for (const q of ['pick=tea', 'pick=', '']) expect(parseKind(p(q))).toBeUndefined();
    expect(parseBrewers(p('brewers=Custom'))).toBe('custom');
    for (const q of ['brewers=site', '']) expect(parseBrewers(p(q))).toBeUndefined();
  });
  it('b is a dripper gear key, lowercased', () => {
    expect(parseBrewerKey(p('b=dripper-origami-ceramic-01'))).toBe('dripper-origami-ceramic-01');
    expect(parseBrewerKey(p('b=Dripper-V60'))).toBe('dripper-v60');
    for (const q of ['b=grinder-x', 'b=%3Cscript%3E', 'b=', 'b=12', '']) expect(parseBrewerKey(p(q))).toBeUndefined();
  });
  it('held: with is the other kind, withname a custom entry, with wins', () => {
    expect(parseHeld(p('with=12'), 'brewer')).toEqual({ ref: '12' });
    expect(parseHeld(p('with=Dripper-X'), 'coffee')).toEqual({ ref: 'dripper-x' });
    expect(parseHeld(p('with=dripper-x'), 'brewer')).toBeUndefined();
    expect(parseHeld(p('with=12'), 'coffee')).toBeUndefined();
    expect(parseHeld(p('withname=%20Blue+Bottle%20'), 'coffee')).toEqual({ name: 'Blue Bottle' });
    expect(parseHeld(p(`withname=${'a'.repeat(200)}`), 'brewer')).toEqual({ name: 'a'.repeat(80) });
    expect(parseHeld(p('with=12&withname=V60'), 'brewer')).toEqual({ ref: '12' });
    expect(parseHeld(p('with=bad&withname=V60'), 'brewer')).toEqual({ name: 'V60' });
    expect(parseHeld(p(''), 'coffee')).toBeUndefined();
  });
  it('pickParams writes pick=brewer, and pick=coffee only with a held pick', () => {
    expect(pickParams({ kind: 'brewer' }).toString()).toBe('pick=brewer');
    expect(pickParams({ kind: 'coffee', game: 'd20' }).toString()).toBe('game=d20');
    expect(pickParams({ game: 'd20', with: 'dripper-x' }).toString()).toBe('pick=coffee&game=d20&with=dripper-x');
    expect(pickParams({ kind: 'coffee', withname: 'V60' }).toString()).toBe('pick=coffee&withname=V60');
    expect(pickParams({ kind: 'brewer', with: '12' }).toString()).toBe('pick=brewer&with=12');
    expect(pickParams({ kind: 'brewer', game: 'd20', roll: 4, b: 'dripper-x', crit: 'fail' }).toString()).toBe('pick=brewer&game=d20&roll=4&b=dripper-x&crit=fail');
    expect(pickParams({ kind: 'brewer', brewers: 'custom', name: 'V60', crit: 'success' }).toString()).toBe('pick=brewer&brewers=custom&name=V60&crit=success');
  });
});

describe('brewer rules codes', () => {
  it('round trip', () => {
    const rules = { ...BREWER_DEFAULTS, mode: 'type' as const, typesOff: ['machines' as const], valuesOff: { shape: ['cone'] }, archived: true, repeats: false };
    expect(decodeRulesLink(encodeRulesLink('Cones', rules, 'brewer')!, 'brewer')).toEqual({ name: 'Cones', rules });
    expect(decodeRulesLink(encodeRulesLink('A', BREWER_DEFAULTS, 'brewer')!, 'brewer')).toEqual({ name: 'A', rules: BREWER_DEFAULTS });
  });
  it('a coffee code read as brewer rules is still valid brewer rules', () => {
    const code = encodeRulesLink('A', { ...DEFAULT_RULES, sort: 'name', excluded: [3], categories: ['open'] })!;
    const got = decodeRulesLink(code, 'brewer')!;
    expect(got.rules).toEqual(parseBrewerRules(got.rules));
  });
  it('an existing coffee code decodes as before', () => {
    const code = btoa('{"n":"A","r":{"sort":"bogus","includeDecaf":true,"categories":7}}').replace(/=+$/, '');
    expect(decodeRulesLink(code)).toEqual({ name: 'A', rules: { ...DEFAULT_RULES, includeDecaf: true } });
  });
});

describe('shareHref', () => {
  it('no share path reads the kind memory', () => {
    const remembered = serializeChoice('brewer', 1000);
    for (const p of [{}, { game: 'd20' as const }, { game: 'wheel' as const, defaultRules: true }, { coffees: 'custom' as const, name: 'x' }, { c: 3 }, { kind: 'brewer' as const, b: 'dripper-v60' }]) {
      const got = new URL(shareHref(pickParams(p)), 'http://x').searchParams;
      expect(resolveKind(got, remembered, 2000)).toBe('kind' in p ? 'brewer' : 'coffee');
    }
    expect(shareHref(pickParams({ game: 'd20' }))).toBe('/pick?game=d20&pick=coffee');
    expect(shareHref(pickParams({ game: 'd20', defaultRules: true }))).toBe('/pick?game=d20&rules=default');
  });
});
