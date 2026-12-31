export const VIEW_AS_REFUSAL = 'Not available while viewing as someone';

const U = String.raw`(?:/users/[^/]+)?`; // the old unprefixed paths redirect into /users/<name>, so they count too
const re = (body: string) => new RegExp(`^${U}/${body}(/|$)`);

// Action name the way Kit reads it: the first query key that starts with "/".
const action = (search: string): string | null => {
  for (const k of new URLSearchParams(search).keys()) if (k.startsWith('/')) return k.slice(1);
  return null;
};

// Closed for every method: sign-in details, /admin, sign-up and Discord linking, the alerts (they stay unread for the person).
const CLOSED = [
  re('admin'), re('signup'), re('account/security'), re('login/discord'), /^\/users\/[^/]+\/api\/alerts(\/|$)/
];

// Open for writes while viewing: the person's data pages and their APIs, the settings that are not sign-in or privacy.
// Anything not listed here is refused (default deny), so a new route stays closed until it is added.
const OPEN_WRITE = [
  re('(?:coffees|on-deck|pick|subscriptions|gear|water|recipes|stats|recaps|shots)'),
  re('api/(?:coffees|gear|pick|recaps|subscriptions)'),
  re('account/(?:time|brewing|ratings)'), /^(?:\/users\/[^/]+)?\/account\/?$/,
  /^\/view-as\/stop\/?$/, /^\/s\/?$/, /^\/csp-report\/?$/
];
// Pages whose actions are picked one by one (the page itself is open; its upload key, privacy and password actions are not).
const OPEN_ACTIONS: [RegExp, string[]][] = [
  [re('account/bean-conqueror'), ['importBeanConqueror', 'create', 'linkBeanConqueror', 'dismissBeanConqueror', 'acceptWaterWarning', 'unacceptWaterWarning', 'undismissBeanConqueror', 'createBags', 'bagPrefill', 'undoBatch', 'saveChoices']], // and its review and export pages
  [re('account/profile'), ['displayName']], // not rename: that changes the sign-in name
  [re('setup'), ['basics', 'import', 'create', 'skip']]
];

/** What an admin must not do while viewing as someone. Reads are open except the closed pages; writes are open only where listed. */
export function offLimits(pathname: string, method: string, search: string): boolean {
  if (CLOSED.some((r) => r.test(pathname))) return true;
  const m = method.toUpperCase();
  if (m === 'GET' || m === 'HEAD') return false;
  if (pathname === '/login' && m === 'POST' && action(search) === 'logout') return false;
  if (OPEN_WRITE.some((r) => r.test(pathname))) return false;
  const a = action(search);
  return !OPEN_ACTIONS.some(([r, names]) => r.test(pathname) && a !== null && names.includes(a));
}
