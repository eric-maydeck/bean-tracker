import { unitGap, withUnit } from './unitGap.ts';
import { usd } from './money.ts';
import type { BrewerType } from './insightsUrl.ts';
// An http(s) address of sane length.
export function isWebUrl(s: string): boolean {
  try { return /^https?:$/.test(new URL(s).protocol) && s.length <= 2000; } catch { return false; }
}

export const TOOL_KINDS = ['basket', 'portafilter', 'tamper', 'puckscreen', 'filter', 'burrs', 'accessory'] as const;
export type ToolKind = (typeof TOOL_KINDS)[number];
export const ESPRESSO_TOOL_KINDS = ['basket', 'portafilter', 'tamper', 'puckscreen'] as const;
export const isEspressoTool = (k: string) => (ESPRESSO_TOOL_KINDS as readonly string[]).includes(k);
export const GEAR_KINDS = ['grinder', 'burrs', 'dripper', 'basket', 'portafilter', 'tamper', 'puckscreen', 'filter', 'accessory'] as const;
export type GearKind = (typeof GEAR_KINDS)[number];
export const KIND_LABEL: Record<GearKind, string> = {
  dripper: 'Dripper', filter: 'Filter', grinder: 'Grinder', basket: 'Basket', portafilter: 'Portafilter', tamper: 'Tamper',
  puckscreen: 'Puck screen', accessory: 'Accessory', burrs: 'Burr set'
};
export const KIND_PLURAL: Record<GearKind, string> = {
  dripper: 'Drippers', filter: 'Filters', grinder: 'Grinders', basket: 'Baskets', portafilter: 'Portafilters', tamper: 'Tampers',
  puckscreen: 'Puck screens', accessory: 'Accessories', burrs: 'Burr sets'
};

// The gear page's sections: a brewer files under its brew type's word (Drippers / Machines / Brewers), the rest by kind.
export const GEAR_SECTIONS = ['grinders', 'burr-sets', 'machines', 'drippers', 'brewers', 'baskets', 'portafilters', 'tampers', 'puck-screens', 'filters', 'accessories'] as const;
export type GearSection = (typeof GEAR_SECTIONS)[number];
export const SECTION_LABEL: Record<GearSection, string> = {
  drippers: 'Drippers', machines: 'Machines', brewers: 'Brewers', filters: 'Filters', grinders: 'Grinders', baskets: 'Baskets', portafilters: 'Portafilters',
  tampers: 'Tampers', 'puck-screens': 'Puck screens', accessories: 'Accessories', 'burr-sets': 'Burr sets'
};
const KIND_SECTION: Record<Exclude<GearKind, 'dripper'>, GearSection> = {
  filter: 'filters', grinder: 'grinders', basket: 'baskets', portafilter: 'portafilters', tamper: 'tampers', puckscreen: 'puck-screens', accessory: 'accessories', burrs: 'burr-sets'
};
export const sectionOf = (kind: GearKind, type?: BrewerType): GearSection =>
  kind !== 'dripper' ? KIND_SECTION[kind] : !type || type === 'pourover' ? 'drippers' : type === 'espresso' || type === 'batch' ? 'machines' : 'brewers'; // mirrors brewerKindLabel (not imported: its module chain breaks plain node)

// The labels with the account's brewer word in place of 'Dripper' (Dripper / Machine / Brewer, from brewerKindLabel / brewerListLabel). The kind key stays 'dripper'.
export const kindLabel = (k: GearKind, brewer?: string): string => (k === 'dripper' && brewer ? brewer : KIND_LABEL[k]);
// A gear card's kind parts: a brewer adds its brew type (["Machine", "Espresso"]); the line joins them, the dialog shows one badge each.
export const kindParts = (k: GearKind, brewer?: string, typeLabel?: string): string[] =>
  k === 'dripper' && typeLabel ? [kindLabel(k, brewer), typeLabel] : [kindLabel(k, brewer)];
export const kindLine = (k: GearKind, brewer?: string, typeLabel?: string): string => kindParts(k, brewer, typeLabel).join(' · ');
export const kindPlural = (k: GearKind, brewer?: string): string => (k === 'dripper' && brewer ? `${brewer}s` : KIND_PLURAL[k]);

// The trophy cards split into active and the retired shelf.
export function shownTrophies<T extends { retired: boolean }>(list: readonly T[]): { active: T[]; retired: T[] } {
  return { active: list.filter((t) => !t.retired), retired: list.filter((t) => t.retired) };
}

// The per-kind metadata standard. `options` are datalist suggestions (free text is the "other"); `aliases` are the
// lowercased product-page labels the importer matches.
export interface GearField {
  key: string; label: string; type: 'text' | 'number' | 'money' | 'url' | 'select';
  unit?: string; min?: number; max?: number; options?: readonly string[]; aliases?: readonly string[];
  help?: string; // the edit form's "?" tip
}
const text = (key: string, label: string, options?: readonly string[], aliases: readonly string[] = [label.toLowerCase()], help?: string): GearField =>
  ({ key, label, type: 'text', options, aliases, help });
const num = (key: string, label: string, unit: string, min: number, max: number, aliases: readonly string[] = [label.toLowerCase()], help?: string): GearField =>
  ({ key, label, type: 'number', unit, min, max, aliases, help });

const sel = (key: string, label: string, options: readonly string[], help?: string): GearField => ({ ...text(key, label, options, undefined, help), type: 'select' });
const YES_NO = ['Yes', 'No'] as const;

export const COMMON_FIELDS: readonly GearField[] = [
  // Two to a row on the view and edit screens: Brand | Official website, then Model | Cost.
  text('brand', 'Brand', undefined, ['brand', 'manufacturer']),
  { key: 'website', label: 'Official website', type: 'url', aliases: ['official website', 'website'] },
  text('model', 'Model', undefined, ['model', 'model number']),
  { key: 'cost', label: 'Cost', type: 'money', min: 0, max: 100000, aliases: ['cost', 'price'] }
];
export const OWN_DATA_SIMILAR = "Yes, use similar gear's brews";
export const OWN_DATA_ONLY = "No, only this gear's brews";
const ownData = { ...text('ownData', 'Learn from similar gear?', [OWN_DATA_SIMILAR, OWN_DATA_ONLY], undefined,
  "Brew now suggests grind settings, a brew temperature, and a recipe using data from your past brews. Yes: also uses brews from similar gear (e.g. other ~60° cones) when there isn't much data. No: uses only brews made with this exact gear. Choose this for gear that brews differently."), type: 'select' as const };
export const SETTING_FORMATS = ['Number (e.g. 5.5)', 'Dotted (e.g. 1.4.2)', 'Custom (any text)'] as const;
const POUR_FIELDS: readonly GearField[] = [
    text('shape', 'Shape', ['Conical', 'Flat bottom', 'Wave', 'Hybrid'], undefined,
      "The dripper's bed shape. Conical (V60, Origami): one drain point. Flat bottom (Kalita Wave, Orea): an even bed. Wave/hybrid: between."),
    num('coneAngle', 'Cone angle', '°', 0, 180, ['cone angle', 'angle']),
    text('material', 'Material', ['Plastic', 'Tritan', 'Ceramic', 'Glass', 'Metal'], ['material', 'materials'],
      'What the brewer is made of. Plastic and Tritan hold little heat; ceramic and glass need preheating; metal heats fast.'),
    text('flow', 'Flow', ['Open', 'Restricted', 'Valve / immersion'], ['flow', 'flow rate'],
      'How fast it drains on its own. Open: grind and pour set the speed (V60). Restricted: small holes slow it (Kalita, Melitta). Valve / immersion: a valve holds the water until released (Hario Switch, Clever).'),
    text('size', 'Size', ['01', '02', '03'], undefined,
      "The maker's size code: 01 for 1–2 cups (~200–350mL), 02 for 1–4 cups (~300–600mL), 03 for larger batches.")
];
const BREW_HEAD: readonly GearField[] = [
    { ...text('brewType', 'Brew type', ['Pour-over', 'Espresso', 'Immersion', 'Batch brew', 'Soup', 'Other'], undefined,
      "Blank follows the style set in BQ. Set it when BQ's style is wrong for this brewer (BQ styles custom methods Espresso by default)."), type: 'select' as const },
  ownData
];
const MACHINE_FIELDS: readonly GearField[] = [
  sel('heating', 'Heating', ['Thermoblock', 'Single boiler', 'Heat exchanger', 'Dual boiler'], 'How it heats the water: on demand (thermoblock) or in a boiler (single, heat exchanger, dual).'),
  sel('machineStyle', 'Style', ['Pump', 'Spring lever', 'Manual lever', 'Steam', 'Super-automatic'], 'How it makes pressure: a pump, a lever by spring or hand, steam, or a super-automatic that does it all.'),
  sel('pump', 'Pump', ['Vibration', 'Rotary', 'Gear', 'None'], 'What pushes the water through the puck. Vibration is the cheapest and loudest, rotary is quieter and steadier; none for a lever or steam machine.'),
  { ...num('groupSize', 'Group size', 'mm', 40, 70, ['group size', 'group head size', 'group head', 'portafilter size']), options: ['58', '54', '53', '51', '49'] },
  num('boilerSize', 'Boiler size', 'mL', 0, 5000, ['boiler size', 'boiler capacity', 'boiler', 'boiler volume']),
  sel('pid', 'PID', YES_NO, 'A controller that holds the boiler temperature steady.'),
  sel('pressureProfiling', 'Pressure profiling', YES_NO, 'Whether you can change the brew pressure during a shot.'),
  sel('flowControl', 'Flow control', YES_NO, 'Whether you can change the water flow during a shot, e.g. with a paddle or valve.'),
  num('pumpPressure', 'Pump pressure setting', 'bar', 0, 20, ['pump pressure', 'pump pressure setting', 'pressure']),
];
const MATERIAL_FIELD = POUR_FIELDS.find((f) => f.key === 'material')!;
const SOUP_FIELDS: readonly GearField[] = [num('basketDiameter', 'Basket diameter', 'mm', 20, 120, ['basket diameter']), MATERIAL_FIELD];
const DIAMETER = num('diameter', 'Diameter', 'mm', 40, 70);
const unionByKey = (...lists: (readonly GearField[])[]): GearField[] => [...new Map(lists.flat().map((f) => [f.key, f])).values()];
export const BURR_KEYS = ['burrType', 'burrName', 'burrSize', 'burrCoating'] as const;
const GRINDER_FIELDS: readonly GearField[] = [
  text('type', 'Type', ['Hand', 'Electric'], undefined,
    'Hand (1Zpresso, Comandante, Kingrinder) or Electric (Baratza, Fellow, DF64).'),
  text('burrType', 'Burr type', ['Conical', 'Flat'], ['burr type', 'burr shape', 'burrs'],
    'Conical burrs (most hand grinders) or flat burrs (many electric grinders, e.g. SSP 102 Brew).'),
  text('burrName', 'Burr name', undefined, ['burr name', 'burr set']),
  num('burrSize', 'Burr size', 'mm', 10, 150, ['burr size', 'burr diameter']),
  text('burrCoating', 'Burr coating', ['Stainless steel', 'Hardened steel', 'Titanium (TiN)', 'DLC', 'Red Speed', 'Silver Knight'], ['burr coating', 'coating', 'burr material'],
    "The burr's finish. Plain stainless or hardened steel, or a coating (Titanium TiN, DLC, Red Speed, Silver Knight) that mainly lasts longer."),
  { ...text('adjustment', 'Adjustment', ['Stepped', 'Stepless'], ['adjustment', 'adjustment type'],
    'Stepped grinders click between fixed settings; stepless ones turn smoothly to any setting.'), type: 'select' },
  num('stepSize', 'Step size', 'µm', 0.1, 1000, ['step size', 'step', 'micron per step'],
    'How far one click moves the burrs, in microns (µm): ~12–25µm on most hand grinders, smaller is finer control.'),
  // Speed: the plain `rpm` for fixed-speed grinders, the conversion set when BQ marks the grinder's speed adjustable.
  num('rpm', 'Motor speed', 'RPM', 1, 20000, []),
  // Convert first so each dial value and its RPM share a form row (dial left, RPM right).
  { ...text('rpmConvert', 'Convert dial to RPM', ['Yes', 'No'], [],
    "Yes: BQ's speed is a dial setting; enter the dial range and the RPM at each end (linear between). No: BQ's speed is already RPM."), type: 'select' },
  num('dialMin', 'Dial min', '', 0, 1000, []),
  num('rpmMin', 'Speed at dial min', 'RPM', 1, 20000, []),
  num('dialMax', 'Dial max', '', 0, 1000, []),
  num('rpmMax', 'Speed at dial max', 'RPM', 1, 20000, []),
  // Last, so the dial/RPM pairs above keep their form rows.
  { ...text('settingFormat', 'Setting format', SETTING_FORMATS, [],
    "The shape of this grinder's grind settings. Blank: worked out from this grinder's brews. Custom: any text, never flagged. The import data warnings on Account use it to flag settings in the other shape."), type: 'select' }
];

export const KIND_FIELDS: Record<GearKind, readonly GearField[]> = {
  // Every brew type's fields, so parseGearValues keeps a value whichever type the brewer is now; fieldsFor shows one set.
  dripper: unionByKey(BREW_HEAD, POUR_FIELDS, MACHINE_FIELDS, SOUP_FIELDS),
  basket: [
    num('dose', 'Dose', 'g', 1, 40, ['dose', 'capacity', 'basket size', 'basket capacity']), DIAMETER,
    sel('style', 'Style', ['Ridged', 'Ridgeless']), sel('walls', 'Walls', ['Straight', 'Tapered'], 'Straight walls hold the same width top to bottom; tapered walls narrow toward the base.'),
    sel('pressurized', 'Pressurized (dual wall)', YES_NO, 'A dual-wall basket has a tiny outlet hole that builds pressure for you, so it forgives grind and tamp.'), text('holePattern', 'Hole pattern')
  ],
  portafilter: [
    sel('style', 'Style', ['Bottomless', 'Single spout', 'Double spout']), DIAMETER,
    text('material', 'Material', undefined, ['material', 'materials'])
  ],
  tamper: [
    DIAMETER, sel('base', 'Base', ['Flat', 'Convex', 'Ripple']),
    sel('type', 'Type', ['Standard', 'Calibrated', 'Self-levelling'], 'Calibrated tampers click at a set force; self-levelling ones keep the tamp flat.')
  ],
  puckscreen: [
    DIAMETER, num('thickness', 'Thickness', 'mm', 0.1, 5),
    sel('type', 'Type', ['Mesh', 'Etched'])
  ],
  accessory: [
    text('type', 'Type', ['WDT tool', 'Dosing funnel', 'Distributor', 'Scale', 'Flow control', 'Refractometer', 'Thermometer', 'Knock box', 'Other'])
  ],
  grinder: GRINDER_FIELDS,
  // No Burr name: the set's own name says it.
  burrs: [...GRINDER_FIELDS.filter((f) => f.key !== 'burrName' && (BURR_KEYS as readonly string[]).includes(f.key)), text('mounting', 'Mounting')],
  filter: [
    text('material', 'Material', ['Paper', 'Cloth', 'Metal'], ['material', 'materials'],
      'Paper is the norm (bleached or natural/unbleached); cloth gives more body; metal lets oils and fines through.'),
    text('shape', 'Shape', ['Cone', 'Wave', 'Flat-bottom basket'], undefined,
      "The paper's shape, matching the dripper. Cone (V60, Origami), wave (Kalita Wave, 155/185), flat-bottom basket (Melitta-style, batch brewers)."),
    text('fits', 'Size', ['01', '02', '155', '185'], ['fits', 'fit', 'compatibility', 'size'],
      'The size code it fits: 01 or 02 for cones, 155 or 185 for wave filters.'),
    text('flow', 'Flow', ['Fast', 'Medium', 'Slow'], ['flow', 'flow rate'],
      'How fast the paper drains, as the maker describes it. Fast (Sibarist Fast, Cafec T-90), medium (Hario tabbed), slow (thicker papers).'),
    ownData
  ]
};
export const CONVERT_KEYS = ['rpmConvert', 'dialMin', 'dialMax', 'rpmMin', 'rpmMax'];
// A grinder shows `rpm` or the dial conversion set, by whether BQ marks its speed adjustable.
// A brewer shows Brew type and Learn-from-similar first, then the set for its brew type (machine for espresso / batch, soup, only Material for immersion / other, pour-over otherwise).
const brewerFields = (t?: BrewerType): readonly GearField[] =>
  [...BREW_HEAD, ...(t === 'espresso' || t === 'batch' ? MACHINE_FIELDS : t === 'soup' ? SOUP_FIELDS : t === 'immersion' || t === 'other' ? [MATERIAL_FIELD] : POUR_FIELDS)];
export const fieldsFor = (kind: GearKind, opts: { adjustableSpeed?: boolean; brewType?: BrewerType } = {}): GearField[] =>
  [...COMMON_FIELDS, ...(kind === 'dripper' ? brewerFields(opts.brewType) : KIND_FIELDS[kind])].filter((f) => f.key === 'rpm' ? !opts.adjustableSpeed : !CONVERT_KEYS.includes(f.key) || !!opts.adjustableSpeed);

// The gear card's order, shared by the edit form and the read-only card. Rows are pairs: after Brand | Website and Model | Cost comes
// Ownership | one field pulled up from below, so the pairs after it stay as they are. A tool card's row is Kind | Ownership instead.
const BESIDE_OWNERSHIP = ['size', 'fits', 'groupSize', 'basketDiameter', 'settingFormat', 'material'];
export function cardFields(kind: GearKind, { tool = false, ...opts }: Parameters<typeof fieldsFor>[1] & { tool?: boolean } = {}): GearField[] {
  const fields = fieldsFor(kind, opts);
  const beside = tool ? undefined : BESIDE_OWNERSHIP.map((k) => fields.find((f) => f.key === k)).find(Boolean);
  return beside ? [...fields.slice(0, 4), beside, ...fields.slice(4).filter((f) => f !== beside)] : fields;
}

export type GearValues = Record<string, string | number>;
export const specText = (f: GearField, v: string | number) => (f.type === 'money' ? usd(+v) : f.unit ? withUnit(v, f.unit) : String(v));
// The first n filled-in specs as [label, text], in the form's order, so the brand comes first (links and the model skipped: the name carries it): a tip's short list.
export const topSpecs = (t: { kind: GearKind; values: GearValues; adjustableSpeed: boolean; brewType?: BrewerType | null }, n: number): [string, string][] =>
  fieldsFor(t.kind, { adjustableSpeed: t.adjustableSpeed, brewType: t.brewType ?? undefined }).filter((f) => f.type !== 'url' && f.key !== 'model' && t.values[f.key] !== undefined).slice(0, n).map((f) => [f.label, specText(f, t.values[f.key])]);
const MAX_TEXT = 120;

// Validates a details form/import payload: known keys only, trimmed, blanks dropped. First problem wins.
export function parseGearValues(kind: GearKind, raw: unknown): { values: GearValues } | { error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'Details must be an object' };
  const input = raw as Record<string, unknown>, values: GearValues = {};
  for (const f of [...COMMON_FIELDS, ...KIND_FIELDS[kind]]) {
    const v = input[f.key];
    const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : '';
    if (!s) continue;
    if (f.type === 'number' || f.type === 'money') {
      const n = Number(s);
      if (!Number.isFinite(n) || n < (f.min ?? -Infinity) || n > (f.max ?? Infinity))
        return { error: `${f.label} must be ${f.min}–${f.max}${f.unit ? `${unitGap(f.unit)}${f.unit}` : ''}` };
      values[f.key] = f.type === 'money' ? Math.round(n * 100) / 100 : n;
    } else if (f.type === 'url') {
      if (!isWebUrl(s)) return { error: `${f.label} isn't a web address` };
      values[f.key] = s;
    } else if (f.type === 'select') {
      if (f.options?.includes(s)) values[f.key] = s; // else dropped: a kind switch can leave a value the new kind's list lacks (Scale -> tamper)
    } else {
      if (s.length > MAX_TEXT) return { error: `${f.label} is too long (${MAX_TEXT} characters at most)` };
      values[f.key] = s;
    }
  }
  if (kind === 'grinder' && values.adjustment !== 'Stepped') delete values.stepSize; // a step only means something on a stepped grinder
  if (kind === 'grinder') {
    if (values.type === 'Hand') delete values.rpm; // a hand grinder has no motor speed
    if (values.rpmConvert === 'Yes') {
      const need = KIND_FIELDS.grinder.find((f) => CONVERT_KEYS.slice(1).includes(f.key) && values[f.key] === undefined);
      if (need) return { error: `${need.label} is required to convert the dial to RPM` };
      if (+values.dialMax <= +values.dialMin) return { error: 'Dial max must be above dial min' };
    } else for (const k of CONVERT_KEYS.slice(1)) delete values[k]; // the dial range only means something when converting
  }
  return { values };
}
