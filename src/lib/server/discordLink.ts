// Where a Discord link attempt ends: the account page, or the setup wizard's sign-in step when it started there.
export const linkResult = (username: string, result: 'linked' | 'taken' | 'failed' | 'reauth', back?: 'setup') =>
  back === 'setup' ? `/users/${username}/setup?step=signin&discord=${result}` : `/users/${username}/account/security?discord=${result}`;
