import { describe, expect, it } from 'vitest';
import { GEAR_SECTIONS } from './gear.ts';
import { gearRedirect, parseGear, serializeGear, statsLink, type GearUrlState } from './gearUrl.ts';

describe('gear url state', () => {
  it('parses the two params; a legacy gear= is ignored', () => {
    expect(parseGear(new URLSearchParams('gear=grinder&retired=open&card=Grinder-ZP6-Special'))).toEqual({
      retired: [...GEAR_SECTIONS], card: 'grinder-zp6-special'
    });
    expect(parseGear(new URLSearchParams('gear=kettle&retired=yes'))).toEqual({});
  });
  it('parses an accessory card and its retired shelf', () => {
    expect(parseGear(new URLSearchParams('card=accessory-switch-base&retired=accessory'))).toEqual({ retired: ['accessories'], card: 'accessory-switch-base' });
  });
  it('reads the retired section list in GEAR_SECTIONS order, dropping junk and repeats', () => {
    expect(parseGear(new URLSearchParams('retired=Filters,kettle,dripper,dripper'))).toEqual({ retired: ['machines', 'drippers', 'brewers', 'filters'] });
    expect(parseGear(new URLSearchParams('retired=,'))).toEqual({});
  });
  it('parses section slugs, old kind keys and espresso cards', () => {
    expect(parseGear(new URLSearchParams('retired=machines,puck-screens'))).toEqual({ retired: ['machines', 'puck-screens'] });
    expect(parseGear(new URLSearchParams('retired=burr-sets&card=burrs-burr-set-a'))).toEqual({ retired: ['burr-sets'], card: 'burrs-burr-set-a' });
    expect(parseGear(new URLSearchParams('retired=dripper'))).toEqual({ retired: ['machines', 'drippers', 'brewers'] });
    expect(parseGear(new URLSearchParams('retired=Open')).retired).toEqual([...GEAR_SECTIONS]);
    expect(parseGear(new URLSearchParams('card=PuckScreen-IMS-200')).card).toBe('puckscreen-ims-200');
    expect(parseGear(new URLSearchParams('card=tamper-x')).card).toBe('tamper-x');
    expect(parseGear(new URLSearchParams('card=kettle-x')).card).toBeUndefined();
  });
  it('drops the retired puck papers section and cards (the kind is gone: puck papers are filters)', () => {
    expect(parseGear(new URLSearchParams('retired=puck-papers,machines&card=puckpaper-x'))).toEqual({ retired: ['machines'] });
  });
  it('round-trips', () => {
    const states: GearUrlState[] = [{ retired: ['filters'] }, { retired: ['machines', 'puck-screens'], card: 'filter-abc' }, { card: 'grinder-zp6-special' }];
    for (const s of states) expect(parseGear(serializeGear(s))).toEqual(s);
    expect(serializeGear({}).toString()).toBe('');
  });
  it('redirects old stats gear urls, dropping the gear kind filter', () => {
    expect(gearRedirect(new URL('http://x/stats?tab=gear&period=2025&card=grinder-zp6-special&gear=grinder'))).toBe('/gear?card=grinder-zp6-special');
    expect(gearRedirect(new URL('http://x/stats?tab=gear&gear=grinder'))).toBe('/gear');
    for (const u of ['/stats?tab=gear', '/stats?tab=overview&gear=dripper', '/stats?card=x']) expect(gearRedirect(new URL('http://x' + u))).toBeNull();
  });
  it('builds stats links', () => {
    expect(statsLink({ kind: 'grinder', key: 'grinder-zp6-special', name: 'ZP6 Special' })).toBe('/stats?grinder=zp6-special');
    expect(statsLink({ kind: 'dripper', key: 'dripper-v60', name: 'V60 02' })).toBe('/stats?brewer=V60+02');
    expect(statsLink({ kind: 'filter', key: 'filter-x', name: 'Abc & D' })).toBe('/stats?filter=Abc+%26+D');
    // machines, soup brewers and baskets link by the lab's slug; a pour-over dripper still by name
    expect(statsLink({ kind: 'dripper', key: 'dripper-linea', name: 'Linea', brewType: 'espresso' }, 'linea')).toBe('/stats?machine=linea');
    expect(statsLink({ kind: 'dripper', key: 'dripper-big', name: 'Big', brewType: 'batch' }, 'big')).toBe('/stats?machine=big');
    expect(statsLink({ kind: 'dripper', key: 'dripper-ladle', name: 'Ladle', brewType: 'soup' }, 'ladle')).toBe('/stats?soupbrewer=ladle');
    expect(statsLink({ kind: 'basket', key: 'basket-vst', name: 'VST 18g' }, 'vst-18g')).toBe('/stats?basket=vst-18g');
    expect(statsLink({ kind: 'dripper', key: 'dripper-v60', name: 'V60', brewType: 'pourover' })).toBe('/stats?brewer=V60');
  });
});
