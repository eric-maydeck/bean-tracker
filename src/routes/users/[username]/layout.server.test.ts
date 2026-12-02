import { describe, it, expect } from 'vitest';
import { load } from './+layout.server';

describe('users layout load', () => {
  it("answers 404 with the hook's message for a missing or unavailable account", () => {
    expect(() => load({ locals: { noAccount: "This account isn't available" }, params: { username: 'x' } } as never)).toThrow(expect.objectContaining({ status: 404, body: expect.objectContaining({ message: "This account isn't available" }) }));
  });
});
