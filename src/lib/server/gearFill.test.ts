import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildGearFill, cleanBrand, cleanModel, matchBrand } from './gearFill';
import { parseShopifyProduct, parseHtmlProduct } from './productParse';

const fx = (n: string) => readFileSync(new URL(`./fixtures/gear-pages/${n}`, import.meta.url), 'utf8');
const shopify = () => parseShopifyProduct(JSON.parse(fx('shopify-grinder.json')), JSON.parse(fx('shopify-grinder.meta.json')));
const URL_ = 'https://store.example.com/products/x';

describe('buildGearFill', () => {
  it('Shopify product: brand, model, price, image, specs from body table', () => {
    const f = buildGearFill(shopify(), { url: URL_, kind: 'grinder', rates: null });
    expect(f.values).toEqual({
      brand: 'Timemore', model: 'C3 Pro Hand Grinder', cost: 89, website: URL_,
      type: 'Hand', burrType: 'Conical', burrSize: 38, burrCoating: 'Stainless steel', adjustment: 'Stepped', stepSize: 18
    });
    expect(f.imageUrl).toBe('https://cdn.example.com/c3pro.jpg');
    expect(f.notes[0]).toBe('Filled 10 fields');
  });
  it('drops stepSize unless the grinder is Stepped, and unknown adjustment text', () => {
    const p = shopify(); p.attributes.adjustment = 'Stepless';
    expect(buildGearFill(p, { url: URL_, kind: 'grinder', rates: null }).values).not.toHaveProperty('stepSize');
    p.attributes.adjustment = '40 clicks'; p.description = '';
    expect(buildGearFill(p, { url: URL_, kind: 'grinder', rates: null }).values).not.toHaveProperty('adjustment');
  });
  it('JSON-LD page: brand from Brand.name', () => {
    const p = parseHtmlProduct(fx('jsonld-dripper.html'))!;
    const f = buildGearFill(p, { url: URL_, kind: 'dripper', rates: null });
    expect(f.values).toMatchObject({ brand: 'Origami', model: 'Dripper M', cost: 36, material: 'Ceramic', flow: 'Open', coneAngle: 60 });
  });
  it('non-USD without rates: cost blank with a note', () => {
    const p = shopify(); p.currency = 'EUR';
    const f = buildGearFill(p, { url: URL_, kind: 'grinder', rates: null });
    expect(f.values).not.toHaveProperty('cost');
    expect(f.notes.join(' ')).toContain("couldn't convert to USD, cost left blank");
  });
  it('no attributes: name, price, image and what the title says', () => {
    const f = buildGearFill(parseHtmlProduct(fx('og-only-filter.html'))!, { url: URL_, kind: 'filter', rates: null });
    expect(f.values).toEqual({ brand: 'Cafec', model: 'Abaca Filter 01', website: URL_, fits: '01' });
    expect(f.imageUrl).toBe('https://cdn.example.com/abaca.jpg');
  });
  it('options fields keep only an option match, normalized; free text fields are unchanged', () => {
    const p = parseHtmlProduct(fx('jsonld-dripper.html'))!;
    p.attributes = { size: 'W108ｘD108ｘH86 millimeters', material: 'ceramic', flow: 'Gravity-fed' };
    const f = buildGearFill(p, { url: URL_, kind: 'dripper', rates: null });
    expect(f.values).not.toHaveProperty('size');
    expect(f.values.material).toBe('Ceramic');
    expect(f.values).not.toHaveProperty('flow');
    p.attributes = { 'burr name': 'Anything goes' };
    expect(buildGearFill(p, { url: URL_, kind: 'grinder', rates: null }).values.burrName).toBe('Anything goes');
    expect(f.notes[0]).toBe(`Filled ${Object.keys(f.values).length} fields`);
  });

  it('prose specs from the description when no labeled line has them (real Hario V60 page)', () => {
    const p = parseShopifyProduct(JSON.parse(fx('shopify-hario-v60-ceramic.json')), { name: 'Hario USA', currency: 'USD' });
    expect(buildGearFill(p, { url: URL_, kind: 'dripper', rates: null }).values).toEqual({
      brand: 'Hario', model: 'V60 Ceramic Coffee Dripper 02', cost: 50, website: URL_,
      shape: 'Conical', coneAngle: 60, material: 'Ceramic', flow: 'Open', size: '02'
    });
  });
  it('a labeled line that matches no option falls back to the prose', () => {
    const p = parseShopifyProduct(JSON.parse(fx('shopify-hario-v60-ceramic.json')), null);
    p.attributes.material = 'Arita porcelain with titanium';
    expect(buildGearFill(p, { url: URL_, kind: 'dripper', rates: null }).values.material).toBe('Ceramic');
  });
});

describe('prose cues', () => {
  const hario = () => parseShopifyProduct(JSON.parse(fx('shopify-hario-v60-ceramic.json')), null);
  it('a brew temperature is never the cone angle; V60 in the title still gives 60', () => {
    for (const temp of ['Brew at 93°C.', 'Use water at 200°F.', 'Water at 93 degrees Celsius.']) {
      const p = hario(); p.description = `${temp} ${p.description}`;
      expect(buildGearFill(p, { url: URL_, kind: 'dripper', rates: null }).values.coneAngle).toBe(60);
    }
  });
  it('a glass server or a user manual is not the gear', () => {
    const p = hario(); p.description = 'Comes with a glass server and a user manual.';
    expect(buildGearFill(p, { url: URL_, kind: 'dripper', rates: null }).values).toMatchObject({ material: 'Ceramic' });
    const g = parseShopifyProduct(JSON.parse(fx('shopify-grinder.json')), null);
    g.title = 'C3 Pro'; g.description = 'See the user manual.';
    expect(buildGearFill(g, { url: URL_, kind: 'grinder', rates: null }).values).not.toHaveProperty('type');
  });
});

describe('cleanBrand', () => {
  it('trims store suffixes, never to empty or an all-caps brand', () => {
    const cases: [string, string][] = [['Hario USA', 'Hario'], ['HarioWS', 'Hario'], ['HarioUSA', 'Hario'], ['Fellow Products Inc.', 'Fellow Products'],
      ['SSP', 'SSP'], ['DF64', 'DF64'], ['Timemore', 'Timemore'], ['USA', 'USA'], ['Hario Store USA', 'Hario']];
    for (const [i, o] of cases) expect(cleanBrand(i)).toBe(o);
  });
});

describe('cleanModel', () => {
  it.each([
    ['LAGOM 01 | 102mm Flat Burr Grinder for Café & Home — OPTION-O — OPTION-O', 'LAGOM 01'],
    ['| ZP6 Special Manual Coffee Grinder', 'ZP6 Special Manual Coffee Grinder'],
    ['Abaca Cup 1 Cone Paper Filter | V60 01 | AC1-100W', 'Abaca Cup 1 Cone Paper Filter'],
    ['V60 Ceramic Coffee Dripper 02 - Metallic Colors', 'V60 Ceramic Coffee Dripper 02'],
    ['ORIGAMI Ceramic Dripper - Small for 1-2 Cup Brewing', 'ORIGAMI Ceramic Dripper'],
    ['Dripper M – Origami', 'Dripper M'],
    ['T-90 Paper Micro-Filters', 'T-90 Paper Micro-Filters'],
    ['| — |', '']
  ])('%s', (title, want) => expect(cleanModel(title)).toBe(want));
});

describe('matchBrand', () => {
  it('takes the stored spelling, case-insensitively; an unknown brand stays as the page has it', () => {
    const known = ['Hario', 'CAFEC', 'FEMOBOOK'];
    expect(matchBrand('HARIO', known)).toBe('Hario');
    expect(matchBrand('Cafec', known)).toBe('CAFEC');
    expect(matchBrand('Femobook', known)).toBe('FEMOBOOK');
    expect(matchBrand('Timemore', known)).toBe('Timemore');
  });
  it('buildGearFill uses the known brand and still strips it from the model', () => {
    const p = parseShopifyProduct(JSON.parse(fx('shopify-hario-v60-ceramic.json')), null);
    p.brand = 'HARIO'; p.title = 'HARIO V60 Dripper 02 | VDC-02W';
    const f = buildGearFill(p, { url: URL_, kind: 'dripper', rates: null, brands: ['Hario'] });
    expect(f.values).toMatchObject({ brand: 'Hario', model: 'V60 Dripper 02' });
  });
});

describe('buildGearFill, espresso gear', () => {
  it('picks groupSize from "Group head: 58mm" and boilerSize from "Boiler"', () => {
    const p = shopify(); p.attributes = { 'group head': '58mm', boiler: '300 mL' };
    expect(buildGearFill(p, { url: URL_, kind: 'dripper', rates: null }).values).toMatchObject({ groupSize: 58, boilerSize: 300 });
  });
  it('picks a basket dose from "Basket size: 18g"', () => {
    const p = shopify(); p.attributes = { 'basket size': '18g' };
    expect(buildGearFill(p, { url: URL_, kind: 'basket', rates: null }).values).toMatchObject({ dose: 18 });
  });
});

describe('buildGearFill, burr sets (#189)', () => {
  it('reads size, type and coating off the title', () => {
    const p = { ...shopify(), title: '64mm Flat Burrs, Red Speed', description: '', attributes: {} };
    expect(buildGearFill(p, { url: URL_, kind: 'burrs', rates: null }).values).toMatchObject({ burrSize: 64, burrType: 'Flat', burrCoating: 'Red Speed' });
  });
  it('fills no Burr name: a set is named by its card', () => {
    const p = { ...shopify(), attributes: { 'burr name': 'Anything goes' } };
    expect(buildGearFill(p, { url: URL_, kind: 'burrs', rates: null }).values).not.toHaveProperty('burrName');
  });
});
