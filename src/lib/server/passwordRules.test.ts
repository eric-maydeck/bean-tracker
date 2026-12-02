import { describe, expect, it } from 'vitest';
import { checkPassword } from './passwordRules.ts';

const who = { username: 'sam', name: 'Samantha Jones' };

describe('checkPassword', () => {
  it('rejects short passwords with the length message', async () => {
    expect(await checkPassword('Short1!', who)).toBe('Use at least 12 characters');
  });
  it.each(['Password1234!', 'Qwertyuiop12!', 'Password-Password-1'])('rejects the weak %s', async (pw) => {
    expect(await checkPassword(pw, who)).toMatch(/^Pick a stronger password/);
  });
  it('names the first missing composition rule', async () => {
    expect(await checkPassword('lowercase-only-1!', who)).toBe('Add an uppercase letter');
    expect(await checkPassword('UPPERCASE-ONLY-1!', who)).toBe('Add a lowercase letter');
    expect(await checkPassword('No-Digits-Here-At-All', who)).toBe('Add a number');
    expect(await checkPassword('NoSymbolsHere123456', who)).toBe('Add a symbol');
    expect(await checkPassword('Éclair-Ünder-Tree-7', who)).toBeNull(); // accented letters count
  });
  it('rejects a password containing the username or name, case-insensitively', async () => {
    expect(await checkPassword('xq7Zk-SAM-vr9Lw2', who)).toBe("Don't include your username or name");
    expect(await checkPassword('xq7Zk-samantha jones-vr9', who)).toBe("Don't include your username or name");
  });
  it('accepts a long random passphrase', async () => {
    expect(await checkPassword('Quiet-Heron-Pours-7', who)).toBeNull();
  });
});
