import { describe, it, expect } from 'vitest';
import { offLimits } from './viewAsLimits.ts';

describe('offLimits', () => {
  it.each([
    ['/users/sam/account/security', 'GET', ''], ['/users/sam/account/security', 'POST', '?/setPassword'],
    ['/users/sam/account/security/totp', 'GET', ''], ['/users/sam/account/security/__data.json', 'GET', ''],
    ['/users/sam/account/privacy', 'POST', '?/visibility'], ['/users/sam/account/privacy', 'POST', '?/help'],
    ['/users/sam/account/bean-conqueror', 'POST', '?/newUploadKey'],
    ['/users/sam/account/data', 'POST', '?/delete'],
    ['/users/sam/setup', 'POST', '?/password'],
    ['/admin', 'GET', ''], ['/admin/users/sam', 'POST', '?/save'], ['/admin/log.csv', 'GET', ''],
    ['/account/security', 'GET', '']
  ])('blocks %s %s %s', (p, m, s) => expect(offLimits(p, m, s)).toBe(true));

  it.each([
    ['/users/sam/coffees', 'POST', '?/save'], ['/users/sam/coffees', 'GET', ''],
    ['/users/sam/account/time', 'POST', '?/save'], ['/users/sam/account/privacy', 'GET', ''],
    ['/users/sam/account/bean-conqueror', 'POST', '?/linkBeanConqueror'], ['/users/sam/account/bean-conqueror', 'GET', ''],
    ['/users/sam/account/data', 'GET', ''], ['/users/sam/account/data/export', 'GET', ''],
    ['/users/sam/setup', 'POST', '?/name'], ['/users/sam/setup', 'GET', '?step=signin'],
    ['/view-as/stop', 'POST', ''], ['/administrators', 'GET', '']
  ])('allows %s %s %s', (p, m, s) => expect(offLimits(p, m, s)).toBe(false));
});
