import { describe, it, expect } from 'vitest';
import { load } from './+page.server';

const go = (visible: string[]) => {
  try {
    load({ params: { username: 'u' }, url: new URL('http://x/users/u?q=a'), locals: { target: { visible: new Set(visible) } } } as never);
  } catch (e) {
    return e;
  }
};

describe('/users/<name> redirect', () => {
  it('skips a hidden coffees to the first visible section, query kept', () =>
    expect(go(['stats', 'pick'])).toMatchObject({ status: 302, location: '/users/u/stats?q=a' }));
  it('nothing visible falls back to coffees', () =>
    expect(go([])).toMatchObject({ status: 302, location: '/users/u/coffees?q=a' }));
});
