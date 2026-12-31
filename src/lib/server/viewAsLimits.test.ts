import { describe, it, expect } from 'vitest';
import { offLimits } from './viewAsLimits.ts';

describe('offLimits', () => {
  it.each([
    ['/users/sam/account/security', 'GET', ''], ['/users/sam/account/security', 'POST', '?/setPassword'],
    ['/users/sam/account/security/totp', 'GET', ''], ['/users/sam/account/security/__data.json', 'GET', ''],
    ['/users/sam/account/privacy', 'POST', '?/visibility'], ['/users/sam/account/privacy', 'POST', '?/help'],
    ['/users/sam/account/bean-conqueror', 'POST', '?/newUploadKey'], ['/users/sam/account/bean-conqueror/review', 'POST', '?/newUploadKey'],
    ['/users/sam/account/bean-conqueror/export', 'POST', '?/newUploadKey'], ['/users/sam/account/bean-conqueror/export', 'POST', ''],
    ['/users/sam/account/data', 'POST', '?/delete'], ['/users/sam/account/data', 'POST', '?x&/delete'],
    ['/users/sam/account/data', 'POST', '?/delete=1'], ['/users/sam/account/data', 'POST', '?%2Fdelete'],
    ['/users/sam/setup', 'POST', '?/password'], ['/users/sam/setup', 'POST', '?/name'], ['/users/sam/setup', 'POST', '?/privacy'], ['/users/sam/setup', 'POST', ''],
    ['/users/sam/account/bean-conqueror', 'POST', '?x&/newUploadKey'], ['/users/sam/account/bean-conqueror', 'POST', ''],
    ['/admin', 'GET', ''], ['/admin/users/sam', 'POST', '?/save'], ['/admin/log.csv', 'GET', ''],
    ['/account/security', 'GET', ''],
    // the reviewer's bypasses and the other sign-in doors
    ['/login/discord', 'GET', '?intent=link'], ['/login/discord/callback', 'GET', '?code=x'], ['/signup', 'GET', ''], ['/signup', 'POST', ''],
    ['/login', 'POST', '?/login'], ['/login/mfa', 'POST', ''], ['/reset/abc', 'POST', ''], ['/invite/abc', 'POST', ''], ['/api/me', 'POST', ''],
    ['/users/sam/account/profile', 'POST', '?/rename'], ['/users/sam/account/profile', 'POST', '?x&/rename'], ['/users/sam/account/profile', 'POST', ''],
    ['/users/sam/api/copy', 'POST', ''], ['/users/sam/api/alerts/dismiss', 'POST', ''], ['/users/sam/api/alerts/mark-read', 'POST', ''], ['/users/sam/api/alerts/mark-read', 'GET', '']
  ])('blocks %s %s %s', (p, m, s) => expect(offLimits(p, m, s)).toBe(true));

  it.each([
    ['/users/sam/coffees', 'POST', '?/save'], ['/users/sam/coffees', 'GET', ''], ['/users/sam/coffees/abc/brew', 'POST', ''],
    ['/users/sam/gear', 'POST', '?/save'], ['/users/sam/api/gear', 'POST', ''], ['/users/sam/api/coffees/commit-batch', 'POST', ''],
    ['/users/sam/account/time', 'POST', '?/save'], ['/users/sam/account/ratings', 'POST', ''], ['/users/sam/account/profile', 'POST', '?/displayName'], ['/s', 'POST', ''], ['/users/sam/account', 'POST', '?/dismissSetup'],
    ['/users/sam/account/privacy', 'GET', ''], ['/users/sam/account/data', 'GET', ''], ['/users/sam/account/data/export', 'GET', ''],
    ['/users/sam/account/bean-conqueror', 'POST', '?/linkBeanConqueror'], ['/users/sam/account/bean-conqueror', 'GET', ''],
    ['/users/sam/account/bean-conqueror', 'POST', '?/undoBatch'], ['/users/sam/account/bean-conqueror/review', 'GET', ''],
    ['/users/sam/account/bean-conqueror/review', 'POST', '?/createBags'], ['/users/sam/account/bean-conqueror/review', 'POST', '?/bagPrefill'],
    ['/users/sam/account/bean-conqueror/review', 'POST', '?/create'], ['/users/sam/account/bean-conqueror/review', 'POST', '?/dismissBeanConqueror'],
    ['/users/sam/account/bean-conqueror/review', 'POST', '?/undismissBeanConqueror'],
    ['/users/sam/account/bean-conqueror/export', 'GET', ''], ['/users/sam/account/bean-conqueror/export', 'POST', '?/saveChoices'],
    ['/users/sam/account/bean-conqueror/export/download', 'GET', '?list=abc'],
    ['/users/sam/setup', 'POST', '?/basics'], ['/users/sam/setup', 'GET', '?step=signin'],
    ['/view-as/stop', 'POST', ''], ['/login', 'POST', '?/logout'], ['/login', 'GET', ''], ['/administrators', 'GET', '']
  ])('allows %s %s %s', (p, m, s) => expect(offLimits(p, m, s)).toBe(false));
});
