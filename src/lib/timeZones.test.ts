import { describe, it, expect } from 'vitest';
import { representativeOf, zoneOptions } from './timeZones.ts';

describe('timeZones', () => {
  it('groups zones by offsets', () => {
    expect(representativeOf('America/Detroit')).toBe('America/New_York');
    expect(representativeOf('America/Phoenix')).not.toBe(representativeOf('America/Denver'));
    expect(representativeOf('Europe/Paris')).toBe(representativeOf('Europe/Berlin'));
    expect(representativeOf('Nope/Zone')).toBe('UTC');
  });
  it('lists a short, labelled set', () => {
    const o = zoneOptions();
    expect(o.length).toBeGreaterThanOrEqual(40);
    expect(o.length).toBeLessThanOrEqual(80);
    const label = (v: string) => o.find((x) => x.value === v)?.label;
    expect(label('America/New_York')).toBe('UTC−05:00/−04:00 · New York');
    expect(label('America/Phoenix')).toBe('UTC−07:00 · Phoenix');
    expect(label('UTC')).toBe('UTC');
  });
  it('keeps a stored zone, ignores an invalid one', () => {
    expect(zoneOptions('America/Detroit').some((x) => x.value === 'America/Detroit')).toBe(true);
    expect(zoneOptions('Nope/Zone')).toEqual(zoneOptions());
  });
});
