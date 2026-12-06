import { describe, it, expect } from 'vitest';
import { GET } from './+server';

describe('/privacy', () => {
  it('redirects permanently to the guide page', () => {
    expect(() => GET()).toThrow(expect.objectContaining({ status: 301, location: '/help/privacy' }));
  });
});
