import { describe, it, expect } from 'vitest';
import { leaveParam } from './leaveUrl';

describe('leaveParam', () => {
  it('reads product or credit, case-insensitive; anything else is no dialog', () => {
    expect(leaveParam(new URLSearchParams('leave=product'))).toBe('product');
    expect(leaveParam(new URLSearchParams('leave=CREDIT'))).toBe('credit');
    expect(leaveParam(new URLSearchParams('leave=other'))).toBeUndefined();
    expect(leaveParam(new URLSearchParams(''))).toBeUndefined();
  });
});
