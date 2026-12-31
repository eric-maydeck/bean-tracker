import { describe, it, expect } from 'vitest';
import { GEAR_KINDS, GEAR_SECTIONS, SECTION_LABEL, sectionOf, TOOL_KINDS, ESPRESSO_TOOL_KINDS, fieldsFor, kindLine, kindParts, parseGearValues, OWN_DATA_ONLY, shownTrophies, topSpecs, cardFields, type GearKind, BURR_KEYS, KIND_FIELDS, KIND_LABEL, KIND_PLURAL } from './gear';

describe('kindParts', () => {
  it('splits a brewer into its word and its brew type, one badge each', () => {
    expect(kindParts('dripper', 'Machine', 'Espresso')).toEqual(['Machine', 'Espresso']);
    expect(kindParts('dripper', 'Brewer', 'Soup')).toEqual(['Brewer', 'Soup']);
    expect(kindParts('dripper')).toEqual(['Dripper']);
    expect(kindParts('grinder', undefined, 'Espresso')).toEqual(['Grinder']);
  });
});

describe('kindLine', () => {
  it('a brewer card shows its word and brew type; other kinds just the kind', () => {
    expect(kindLine('dripper', 'Machine', 'Espresso')).toBe('Machine · Espresso');
    expect(kindLine('dripper', 'Dripper', 'Pour-over')).toBe('Dripper · Pour-over');
    expect(kindLine('dripper', 'Brewer', 'Soup')).toBe('Brewer · Soup');
    expect(kindLine('dripper')).toBe('Dripper');
    expect(kindLine('grinder', undefined, 'Espresso')).toBe('Grinder');
  });
});

const t = (kind: GearKind, name: string, key: string, retired = false) => ({ kind, name, key, retired });
const list = [t('dripper', 'V60', 'dripper-v60'), t('dripper', 'Old', 'dripper-old', true), t('grinder', 'ZP6', 'grinder-zp6', true), t('filter', 'Abaca', 'filter-abaca')];

describe('shownTrophies', () => {
  it('retired cards go to the shelf', () => {
    const r = shownTrophies(list);
    expect(r.active.map((x) => x.key)).toEqual(['dripper-v60', 'filter-abaca']);
    expect(r.retired.map((x) => x.key)).toEqual(['dripper-old', 'grinder-zp6']);
  });
});

describe('parseGearValues', () => {
  it('drops a select value outside its options instead of failing', () => {
    expect(parseGearValues('tamper', { type: 'Scale', brand: 'X' })).toEqual({ values: { brand: 'X' } });
  });
  it('keeps known keys, trims, drops blanks and unknown keys', () => {
    expect(parseGearValues('dripper', { brand: ' Hario ', shape: '', bogus: 'x', coneAngle: '60' }))
      .toEqual({ values: { brand: 'Hario', coneAngle: 60 } });
  });
  it('money rounds to cents; numbers respect their range', () => {
    expect(parseGearValues('grinder', { cost: '199.999', burrSize: '48' })).toEqual({ values: { cost: 200, burrSize: 48 } });
    expect(parseGearValues('grinder', { burrSize: '500' })).toEqual({ error: 'Burr size must be 10–150mm' });
    expect(parseGearValues('grinder', { burrSize: 'abc' })).toEqual({ error: 'Burr size must be 10–150mm' });
  });
  it('website must be http(s)', () => {
    expect(parseGearValues('filter', { website: 'javascript:alert(1)' })).toEqual({ error: "Official website isn't a web address" });
    expect(parseGearValues('filter', { website: 'https://a.co/x' })).toEqual({ values: { website: 'https://a.co/x' } });
  });
  it('text is capped at 120 characters and the input must be an object', () => {
    expect(parseGearValues('filter', { brand: 'x'.repeat(121) })).toEqual({ error: 'Brand is too long (120 characters at most)' });
    expect(parseGearValues('filter', { brand: 'x'.repeat(120) })).toHaveProperty('values');
    expect(parseGearValues('filter', null)).toEqual({ error: 'Details must be an object' });
  });
  it('every kind has its own fields on top of the common ones', () => {
    expect(fieldsFor('grinder').map((f) => f.key)).toContain('burrSize');
    expect(fieldsFor('filter').map((f) => f.key)).not.toContain('burrSize');
    for (const k of GEAR_KINDS) expect(fieldsFor(k).slice(0, 4).map((f) => f.key)).toEqual(['brand', 'website', 'model', 'cost']);
  });
  it('adjustment is a select; the step size is kept only on a Stepped grinder', () => {
    expect(parseGearValues('grinder', { adjustment: 'Stepped', stepSize: '12' })).toEqual({ values: { adjustment: 'Stepped', stepSize: 12 } });
    expect(parseGearValues('grinder', { adjustment: 'Stepless', stepSize: '12' })).toEqual({ values: { adjustment: 'Stepless' } });
    expect(parseGearValues('grinder', { stepSize: '12' })).toEqual({ values: {} });
    expect(parseGearValues('grinder', { adjustment: 'Clicky' })).toEqual({ values: {} }); // an unknown option is dropped, not an error
  });
});

describe('ownData', () => {
  it('is a select on dripper and filter only', () => {
    expect(parseGearValues('dripper', { ownData: OWN_DATA_ONLY })).toEqual({ values: { ownData: OWN_DATA_ONLY } });
    expect(parseGearValues('filter', { ownData: 'bogus' })).toEqual({ values: {} });
    expect(parseGearValues('grinder', { ownData: OWN_DATA_ONLY })).toEqual({ values: {} });
  });
});

describe('grinder RPM', () => {
  const conv = { rpmConvert: 'Yes', dialMin: 1, dialMax: 9, rpmMin: 200, rpmMax: 1700 };
  it('keeps a full dial conversion', () => {
    expect(parseGearValues('grinder', conv)).toEqual({ values: conv });
  });
  it('requires every conversion field and a dial max above the min', () => {
    expect(parseGearValues('grinder', { ...conv, rpmMax: '' })).toEqual({ error: 'Speed at dial max is required to convert the dial to RPM' });
    expect(parseGearValues('grinder', { ...conv, dialMin: 1, dialMax: 1 })).toEqual({ error: 'Dial max must be above dial min' });
  });
  it('drops the dial fields unless converting, and rpm on a hand grinder', () => {
    expect(parseGearValues('grinder', { ...conv, rpmConvert: 'No' })).toEqual({ values: { rpmConvert: 'No' } });
    expect(parseGearValues('grinder', { type: 'Hand', rpm: 60 })).toEqual({ values: { type: 'Hand' } });
    expect(parseGearValues('grinder', { type: 'Electric', rpm: 60 })).toEqual({ values: { type: 'Electric', rpm: 60 } });
  });
  it('fieldsFor shows rpm or the conversion set by adjustable speed', () => {
    const keys = (o?: { adjustableSpeed?: boolean }) => fieldsFor('grinder', o).map((f) => f.key);
    expect(keys({ adjustableSpeed: true })).toContain('rpmConvert');
    expect(keys({ adjustableSpeed: true })).not.toContain('rpm');
    expect(keys()).toContain('rpm');
    expect(keys()).not.toContain('rpmConvert');
  });
  it('pairs each dial value with its RPM on one two-column form row', () => {
    const keys = fieldsFor('grinder', { adjustableSpeed: true }).map((f) => f.key);
    for (const [dial, rpm] of [['dialMin', 'rpmMin'], ['dialMax', 'rpmMax']]) {
      expect(keys.indexOf(dial) % 2).toBe(0);
      expect(keys.indexOf(rpm)).toBe(keys.indexOf(dial) + 1);
    }
  });
});

describe('espresso kinds', () => {
  it('sectionOf puts a brewer by its brew type and others by kind', () => {
    expect(sectionOf('dripper', 'espresso')).toBe('machines');
    expect(sectionOf('dripper', 'soup')).toBe('brewers');
    expect(sectionOf('dripper')).toBe('drippers');
    expect(sectionOf('puckscreen')).toBe('puck-screens');
    for (const s of GEAR_SECTIONS) expect(SECTION_LABEL[s]).toBeTruthy();
    expect(SECTION_LABEL.machines).toBe('Machines');
  });
  it('lists the tool kinds', () => {
    expect(TOOL_KINDS).toEqual(['basket', 'portafilter', 'tamper', 'puckscreen', 'filter', 'burrs', 'accessory']); // the Kind select's order
    expect([...ESPRESSO_TOOL_KINDS]).toEqual(['basket', 'portafilter', 'tamper', 'puckscreen']);
    expect([...GEAR_KINDS]).toEqual(['grinder', 'burrs', 'dripper', 'basket', 'portafilter', 'tamper', 'puckscreen', 'filter', 'accessory']);
    // The /gear panel order, top to bottom (no Puck papers: they are Filters).
    expect([...GEAR_SECTIONS]).toEqual(['grinders', 'burr-sets', 'machines', 'drippers', 'brewers', 'baskets', 'portafilters', 'tampers', 'puck-screens', 'filters', 'accessories']);
  });
  it('a burr set: the grinder\'s burr fields (not Burr name: the set is named) and Mounting, in its own section (#189)', () => {
    const shared = BURR_KEYS.filter((k) => k !== 'burrName');
    expect(KIND_FIELDS.burrs.map((f) => f.key)).toEqual([...shared, 'mounting']);
    for (const k of shared) expect(KIND_FIELDS.burrs).toContain(KIND_FIELDS.grinder.find((f) => f.key === k));
    expect(KIND_FIELDS.grinder.map((f) => f.key)).toContain('burrName');
    // An older payload or stored card that still has it: dropped without an error, as any unknown key.
    expect(parseGearValues('burrs', { burrName: 'x', burrSize: 64 })).toEqual({ values: { burrSize: 64 } });
    expect(sectionOf('burrs')).toBe('burr-sets');
    expect([KIND_LABEL.burrs, KIND_PLURAL.burrs, SECTION_LABEL['burr-sets']]).toEqual(['Burr set', 'Burr sets', 'Burr sets']);
  });
  it('a brewer shows the fields of its brew type', () => {
    const keys = (brewType: 'espresso' | 'immersion' | 'soup' | 'pourover') => fieldsFor('dripper', { brewType }).map((f) => f.key);
    expect(keys('espresso')).toContain('heating');
    expect(keys('espresso')).not.toContain('shape');
    expect(keys('immersion')).not.toContain('basketDiameter');
    expect(keys('soup')).toContain('basketDiameter');
    expect(keys('pourover')).toContain('shape');
    expect((['pourover', 'soup', 'immersion', 'espresso'] as const).map((t) => keys(t).filter((k) => k === 'material').length)).toEqual([1, 1, 1, 0]);
  });
  it('a brewer keeps every type\'s values', () => {
    const r = parseGearValues('dripper', { shape: 'Conical', heating: 'Dual boiler' });
    expect('values' in r && r.values).toEqual({ shape: 'Conical', heating: 'Dual boiler' });
  });
  it('brewer fields lead with Brew type and Learn from similar gear for every type, after the common ones', () => {
    for (const t of [undefined, 'espresso', 'batch', 'soup', 'immersion', 'other'] as const) {
      const keys = fieldsFor('dripper', { brewType: t }).map((f) => f.key);
      expect(keys.slice(4, 6)).toEqual(['brewType', 'ownData']);
    }
  });
  it('pairs start in the left column for every new kind', () => {
    const pairs: Record<string, [string, string][]> = {
      basket: [['dose', 'diameter'], ['style', 'walls'], ['pressurized', 'holePattern']],
      portafilter: [['style', 'diameter']],
      tamper: [['diameter', 'base']],
      puckscreen: [['diameter', 'thickness']]
    };
    for (const [kind, ps] of Object.entries(pairs)) {
      const keys = fieldsFor(kind as GearKind).map((f) => f.key);
      for (const [l, r] of ps) { expect(keys.indexOf(l) % 2).toBe(0); expect(keys.indexOf(r)).toBe(keys.indexOf(l) + 1); }
    }
    const m = fieldsFor('dripper', { brewType: 'espresso' }).map((f) => f.key);
    for (const [l, r] of [['heating', 'machineStyle'], ['pump', 'groupSize'], ['boilerSize', 'pid'], ['pressureProfiling', 'flowControl']]) {
      expect(m.indexOf(l) % 2).toBe(0); expect(m.indexOf(r)).toBe(m.indexOf(l) + 1);
    }
  });
});

describe('topSpecs', () => {
  it('leads with the brand and skips the model (the name carries it)', () => {
    const rows = topSpecs({ kind: 'dripper', adjustableSpeed: false, values: { model: 'V60 Ceramic', brand: 'Hario' } }, 3);
    expect(rows[0][0]).toBe('Brand');
    expect(rows.map(([l]) => l)).not.toContain('Model');
  });
});

describe('cardFields: the gear card order, Ownership (or Kind | Ownership) after the fourth', () => {
  // The pairs from row 3 on, as the edit form and the read-only card lay them out.
  const rows = (kind: GearKind, opts: Parameters<typeof cardFields>[1] = {}) => {
    const keys = cardFields(kind, opts).map((f) => f.key);
    expect(keys.slice(0, 4)).toEqual(['brand', 'website', 'model', 'cost']);
    expect([...keys].sort()).toEqual(fieldsFor(kind, opts).map((f) => f.key).sort());
    const cells = [...(opts.tool ? ['(kind)', '(owned)'] : ['(owned)']), ...keys.slice(4)];
    return Array.from({ length: Math.ceil(cells.length / 2) }, (_, i) => cells.slice(2 * i, 2 * i + 2).join(' | '));
  };
  it('brewers, by brew type', () => {
    expect(rows('dripper', { brewType: 'pourover' })).toEqual(['(owned) | size', 'brewType | ownData', 'shape | coneAngle', 'material | flow']);
    for (const brewType of ['espresso', 'batch'] as const)
      expect(rows('dripper', { brewType }).slice(0, 3)).toEqual(['(owned) | groupSize', 'brewType | ownData', 'heating | machineStyle']);
    expect(rows('dripper', { brewType: 'soup' })).toEqual(['(owned) | basketDiameter', 'brewType | ownData', 'material']);
    for (const brewType of ['immersion', 'other'] as const) expect(rows('dripper', { brewType })).toEqual(['(owned) | material', 'brewType | ownData']);
  });
  it('a grinder keeps each dial value beside its RPM', () => {
    expect(rows('grinder')).toEqual(['(owned) | settingFormat', 'type | burrType', 'burrName | burrSize', 'burrCoating | adjustment', 'stepSize | rpm']);
    expect(rows('grinder', { adjustableSpeed: true }).slice(-3)).toEqual(['stepSize | rpmConvert', 'dialMin | rpmMin', 'dialMax | rpmMax']);
  });
  it('other kinds off a tool card: Size, else Material, else the next field', () => {
    expect(rows('filter')[0]).toBe('(owned) | fits');
    expect(rows('portafilter')[0]).toBe('(owned) | material');
    for (const [kind, next] of [['basket', 'dose'], ['tamper', 'diameter'], ['puckscreen', 'diameter'], ['accessory', 'type']] as const) expect(rows(kind)[0]).toBe(`(owned) | ${next}`);
  });
  it('a tool card: Kind | Ownership, the fields in their own order', () => {
    for (const kind of TOOL_KINDS) {
      expect(cardFields(kind, { tool: true })).toEqual(fieldsFor(kind));
      expect(rows(kind, { tool: true })[0]).toBe('(kind) | (owned)');
    }
  });
});
