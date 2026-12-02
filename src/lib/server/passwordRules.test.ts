import { describe, expect, it } from 'vitest';
import { checkPassword } from './passwordRules.ts';

const who = { username: 'sam', name: 'Samantha Jones' };

describe('checkPassword', () => {
  it('rejects short passwords with the length message', async () => {
    expect(await checkPassword('Short1!', who)).toBe('Use at least 12 characters');
  });
  it.each(['password1234', 'coffeecoffee12', '123456789012', 'qwertyuiopas'])('rejects the weak %s', async (pw) => {
    expect(await checkPassword(pw, who)).toMatch(/^Pick a stronger password/);
  });
  it('rejects a password containing the username or name, case-insensitively', async () => {
    expect(await checkPassword('xq7Zk-SAM-vr9Lw2', who)).toBe("Don't include your username or name");
    expect(await checkPassword('xq7Zk-samantha jones-vr9', who)).toBe("Don't include your username or name");
  });
  it('accepts a long random passphrase', async () => {
    expect(await checkPassword('velvet-ostrich-quarry-tundra-9', who)).toBeNull();
  });
});
