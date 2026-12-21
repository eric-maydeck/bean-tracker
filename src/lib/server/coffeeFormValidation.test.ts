import { describe, it, expect } from 'vitest';
import { parseCoffeeForm, parseSlugField, CoffeeFormError } from './coffeeFormValidation';

function formData(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    fd.set(key, value);
  }
  return fd;
}

describe('parseCoffeeForm', () => {
  it('parses a fully filled-out form', () => {
    const result = parseCoffeeForm(
      formData({
        roaster: 'Test Roasters',
        coffee_name: 'Sample',
        origin: 'Kenya',
        roast_level: 'Light',
        processing: 'Washed',
        amount_g: '200',
        cost: '18.5',
        roast_date: '2026-01-01',
        frozen_start_date: '',
        frozen_end_date: '',
        rest_days_low: '10',
        rest_days_high: '20'
      })
    );
    expect(result.roaster).toBe('Test Roasters');
    expect(result.amount_g).toBe(200);
    expect(result.cost).toBe(18.5);
    expect(result.frozen_start_date).toBeNull();
  });

  it('rejects a missing roaster', () => {
    expect(() => parseCoffeeForm(formData({ roaster: '', coffee_name: 'Sample' }))).toThrow(
      CoffeeFormError
    );
  });

  it('rejects a missing coffee name', () => {
    expect(() => parseCoffeeForm(formData({ roaster: 'Test', coffee_name: '' }))).toThrow(
      CoffeeFormError
    );
  });

  it('keeps a decimal amount', () => {
    expect(parseCoffeeForm(formData({ roaster: 'Test', coffee_name: 'Sample', amount_g: '62.5' })).amount_g).toBe(62.5);
  });

  it('rejects a negative amount', () => {
    expect(() =>
      parseCoffeeForm(formData({ roaster: 'Test', coffee_name: 'Sample', amount_g: '-5' }))
    ).toThrow(CoffeeFormError);
  });

  it('rejects a negative cost', () => {
    expect(() =>
      parseCoffeeForm(formData({ roaster: 'Test', coffee_name: 'Sample', cost: '-5' }))
    ).toThrow(CoffeeFormError);
  });

  it('rejects a malformed date', () => {
    expect(() =>
      parseCoffeeForm(formData({ roaster: 'Test', coffee_name: 'Sample', roast_date: 'not-a-date' }))
    ).toThrow(CoffeeFormError);
  });

  it('rejects a non-numeric amount', () => {
    expect(() =>
      parseCoffeeForm(formData({ roaster: 'Test', coffee_name: 'Sample', amount_g: 'lots' }))
    ).toThrow(CoffeeFormError);
  });

  it('treats a checked decaf checkbox as true', () => {
    const result = parseCoffeeForm(formData({ roaster: 'Test', coffee_name: 'Sample', decaf: 'on' }));
    expect(result.decaf).toBe(true);
  });

  it('reads the Type select: blend only for "1"', () => {
    expect(parseCoffeeForm(formData({ roaster: 'T', coffee_name: 'S', blend: '1' })).blend).toBe(true);
    expect(parseCoffeeForm(formData({ roaster: 'T', coffee_name: 'S', blend: '0' })).blend).toBe(false);
    expect(parseCoffeeForm(formData({ roaster: 'T', coffee_name: 'S' })).blend).toBe(false);
  });

  it('treats a missing decaf field (unchecked checkbox) as false', () => {
    const result = parseCoffeeForm(formData({ roaster: 'Test', coffee_name: 'Sample' }));
    expect(result.decaf).toBe(false);
  });

  it('accepts an http(s) product URL and treats blank as null', () => {
    const base = { roaster: 'R', coffee_name: 'C' };
    expect(parseCoffeeForm(formData({ ...base, product_url: ' https://shoebox.coffee/products/x ' })).product_url).toBe(
      'https://shoebox.coffee/products/x'
    );
    expect(parseCoffeeForm(formData({ ...base, product_url: '' })).product_url).toBeNull();
    expect(parseCoffeeForm(formData(base)).product_url).toBeNull();
  });

  it('rejects a non-http(s) or malformed product URL (it is rendered as a link)', () => {
    const base = { roaster: 'R', coffee_name: 'C' };
    expect(() => parseCoffeeForm(formData({ ...base, product_url: 'javascript:alert(1)' }))).toThrow(CoffeeFormError);
    expect(() => parseCoffeeForm(formData({ ...base, product_url: 'not a url' }))).toThrow(CoffeeFormError);
  });
});

describe('parseSlugField', () => {
  it('passes through a valid slug unchanged', () => {
    expect(parseSlugField(formData({ slug: 'custom-slug' }))).toBe('custom-slug');
  });

  it('trims surrounding whitespace', () => {
    expect(parseSlugField(formData({ slug: '  custom-slug  ' }))).toBe('custom-slug');
  });

  it('returns null for an empty or whitespace-only slug', () => {
    expect(parseSlugField(formData({ slug: '' }))).toBeNull();
    expect(parseSlugField(formData({ slug: '   ' }))).toBeNull();
  });

  it('returns null when the slug field is missing entirely', () => {
    expect(parseSlugField(formData({}))).toBeNull();
  });
});

describe('parseCoffeeForm: set_roaster_default', () => {
  const base = { roaster: 'Norml', coffee_name: 'Sample', image_url: 'https://img.example/logo.png' };

  it('is true when the flag is 1 and roaster and image are set', () => {
    expect(parseCoffeeForm(formData({ ...base, set_roaster_default: '1' })).set_roaster_default).toBe(true);
  });

  it('is false when the flag is absent', () => {
    expect(parseCoffeeForm(formData(base)).set_roaster_default).toBe(false);
  });

  it('is ignored when the image is empty or whitespace', () => {
    expect(parseCoffeeForm(formData({ ...base, image_url: '  ', set_roaster_default: '1' })).set_roaster_default).toBe(false);
  });

  it('does not excuse an empty roaster', () => {
    expect(() => parseCoffeeForm(formData({ ...base, roaster: ' ', set_roaster_default: '1' }))).toThrow('Roaster is required');
  });
});

describe('parseCoffeeForm: roaster_website', () => {
  const base = { roaster: 'Lume', coffee_name: 'Kiambu' };
  it('is the origin of the staged value', () => {
    expect(parseCoffeeForm(formData({ ...base, roaster_website: 'https://lume.coffee/x' })).roaster_website).toBe('https://lume.coffee');
  });
  it('is null when absent, empty or not a web address', () => {
    expect(parseCoffeeForm(formData(base)).roaster_website).toBeNull();
    expect(parseCoffeeForm(formData({ ...base, roaster_website: ' ' })).roaster_website).toBeNull();
    expect(parseCoffeeForm(formData({ ...base, roaster_website: 'javascript:alert(1)' })).roaster_website).toBeNull();
  });
});

describe('parseCoffeeForm: image_source_url', () => {
  const base = { roaster: 'Lume', coffee_name: 'Kiambu', image_url: 'https://cdn.example/a.jpg' };
  it('carries a web address', () => {
    expect(parseCoffeeForm(formData({ ...base, image_source_url: 'https://shop.com/p' })).image_source_url).toBe('https://shop.com/p');
  });
  it('is null when absent, unusable, or the image is empty', () => {
    expect(parseCoffeeForm(formData(base)).image_source_url).toBeNull();
    expect(parseCoffeeForm(formData({ ...base, image_source_url: 'javascript:x' })).image_source_url).toBeNull();
    expect(parseCoffeeForm(formData({ ...base, image_url: '', image_source_url: 'https://shop.com/p' })).image_source_url).toBeNull();
  });
});

describe('parseCoffeeForm subscription_id', () => {
  const base = { roaster: 'R', coffee_name: 'C' };
  it('is absent when the field is not sent', () => {
    expect('subscription_id' in parseCoffeeForm(formData(base))).toBe(false);
  });
  it("parses '' as null and '3' as 3", () => {
    expect(parseCoffeeForm(formData({ ...base, subscription_id: '' })).subscription_id).toBeNull();
    expect(parseCoffeeForm(formData({ ...base, subscription_id: '3' })).subscription_id).toBe(3);
  });
  it.each(['x', '-1', '1.5', '0'])('rejects %s', (v) => {
    expect(() => parseCoffeeForm(formData({ ...base, subscription_id: v }))).toThrow('Pick a subscription from the list');
  });
});

describe('parseCoffeeForm origin details', () => {
  const base = { roaster: 'R', coffee_name: 'C' };
  it('absent fields yield undefined', () => {
    const v = parseCoffeeForm(formData(base));
    expect(v.producer).toBeUndefined();
    expect('farm' in v).toBe(false);
  });
  it('sent fields are trimmed, blank is null', () => {
    const v = parseCoffeeForm(formData({ ...base, producer: ' Ana ', farm: '  ' }));
    expect(v.producer).toBe('Ana');
    expect(v.farm).toBeNull();
  });
});

describe('parseCoffeeForm origin format', () => {
  const base = { roaster: 'R', coffee_name: 'C' };
  it('stores sent fields as submitted, clears blanks, leaves absent undefined', () => {
    const r = parseCoffeeForm(formData({ ...base, elevation: '1500masl', variety: 'SL34 / SL28', region: '', harvest_time: 'Sept 2025' }));
    expect(r).toMatchObject({ elevation: '1500masl', variety: 'SL34 / SL28', region: null, harvest_time: 'Sept 2025' });
    expect(r.farm).toBeUndefined();
  });
});
