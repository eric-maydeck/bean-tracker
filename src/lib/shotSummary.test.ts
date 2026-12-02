import { describe, it, expect } from 'vitest';
import { shotSummary } from './shotSummary';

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
});
