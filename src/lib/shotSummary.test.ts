import { describe, it, expect } from 'vitest';
import { r1, shotSummary } from './shotSummary';

const e = { brewerType: 'espresso', dose: 18, yieldG: 36.4, ratio: 2.022, brewTimeSeconds: 28 } as const;
describe('shotSummary', () => {
  it('espresso with shot time', () => expect(shotSummary(e)).toBe('18g → 36.4g (1:2.0) in 28s'));
  it('without shot time', () => expect(shotSummary({ ...e, brewTimeSeconds: null })).toBe('18g → 36.4g (1:2.0)'));
  it('soup with a yield', () => expect(shotSummary({ ...e, brewerType: 'soup' })).toBe('18g → 36.4g (1:2.0) in 28s'));
  it('pour-over is null', () => expect(shotSummary({ ...e, brewerType: 'pourover' })).toBeNull());
  it('no yield or dose is null', () => {
    expect(shotSummary({ ...e, yieldG: null })).toBeNull();
    expect(shotSummary({ ...e, dose: null })).toBeNull();
  });
  it('dose 0 is null', () => expect(shotSummary({ ...e, dose: 0 })).toBeNull());
  it('null ratio omits the ratio part', () => expect(shotSummary({ ...e, ratio: null })).toBe('18g → 36.4g in 28s'));
  it('ratio 1.95 uses the shared one-decimal helper', () => expect(shotSummary({ ...e, ratio: 1.95 })).toBe(`18g → 36.4g (1:${r1(1.95)}) in 28s`));
});
