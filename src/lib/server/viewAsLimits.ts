export const VIEW_AS_REFUSAL = 'Not available while viewing as someone';
const U =String.raw`(?:/users/[^/]+)?`; // the old unprefixed paths redirect into /users/<name>, so they count too
const WRITE = (m: string) => m !== 'GET' && m !== 'HEAD';
const ACTION = (search: string, name: string) => search === `?/${name}` || search.startsWith(`?/${name}&`);
const under = (pathname: string, section: string) => new RegExp(`^${U}/${section}(/|$)`).test(pathname);

/** What an admin must not do while viewing as someone: sign-in details, privacy and help, the upload key, deleting the account, /admin. */
export function offLimits(pathname: string, method: string, search: string): boolean {
  const w = WRITE(method.toUpperCase());
  if (/^\/admin(\/|$)/.test(pathname)) return true;
  if (under(pathname, 'account/security')) return true;
  if (under(pathname, 'account/privacy')) return w;
  if (under(pathname, 'account/bean-conqueror')) return w && ACTION(search, 'newUploadKey');
  if (under(pathname, 'account/data')) return w && ACTION(search, 'delete');
  if (under(pathname, 'setup')) return w && ACTION(search, 'password');
  return false;
}
