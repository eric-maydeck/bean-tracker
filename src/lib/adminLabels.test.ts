import { describe, it, expect } from 'vitest';
import { auditDetailText } from './adminLabels.ts';

describe('auditDetailText', () => {
  it('renders booleans as Yes and No', () => {
    expect(auditDetailText({ help_off: true })).toBe('Help off: Yes');
    expect(auditDetailText({ help_off: false })).toBe('Help off: No');
  });
  it('capitalizes string values and joins keys', () => {
    expect(auditDetailText({ reason: 'help_ended' })).toBe('Reason: Help ended');
  });
});
