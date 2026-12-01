import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad, RequestEvent } from './$types';
import {
  getDb, getHouseholdSize, lastImportedAt, setHouseholdSize, InvalidHouseholdSizeError, InvalidTimeZoneError, InvalidSettingError,
  getBrewingZone, setBrewingZone, getDisplayZone, setDisplayZone, getDateFormat, setDateFormat, getDefaultCaffeine, setDefaultCaffeine
} from '#lib/server/db.ts';
import { SESSION_COOKIE_NAME, hashPassword, requireOwner, verifyPassword } from '#lib/server/auth.ts';
import { attemptLogin, resolveClientIp } from '#lib/server/loginRateLimit.ts';
import { canTurnOffTotp, clearTrustedDevices, disableTotp, verifyCode } from '#lib/server/mfa.ts';
import { discordConfigured } from '#lib/server/discord.ts';
import { cookieOpts, endSession, isRecentSignIn, listSessions, signOutEverywhere, signOutSession } from '#lib/server/sessions.ts';
import {
  importBeanConquerorData,
  getUnmatchedBeanConquerorBeans,
  countUnmatchedBeanConquerorBeans,
  dismissBeanConquerorBean,
  undismissBeanConquerorBean
} from '#lib/server/beanconqueror.ts';
import { getDistinctFieldValues, getFillHistory } from '#lib/server/coffees.ts';
import { getRoasterImages } from '#lib/server/roasterImages.ts';
import { getRoastLevels } from '#lib/server/roastLevels.ts';
import { getSubscriptionOptions } from '#lib/server/subscriptions.ts';
import { handleCoffeeCreateAndLink } from '#lib/server/coffeeFormActions.ts';
import { queueFillMissing } from '#lib/server/imageFills.ts';
import { linkBeanConquerorBean, unlinkBeanConquerorBean, getLinkableCoffees, BeanLinkError } from '#lib/server/beanConquerorLinks.ts';
import { editBrewList, getBrewDoses, getBrewRatios } from '#lib/server/brewNow/prefs.ts';
import { linkMarks } from '#lib/server/brewNow/outcome.ts';
import { MAX_UPLOAD_BYTES, parseBeanConquerorJson, readBeanConquerorZip } from '#lib/server/beanConquerorJson.ts';
import { acceptWaterWarning, importWarnings, unacceptWaterWarning, waterWarnings } from '#lib/server/importWarnings.ts';
import { queueReadings } from '#lib/server/pourReadings.ts';
import { discoverGroups, listRecipes } from '#lib/server/recipes.ts';
import { uploadStatus } from '#lib/server/visualizerUpload.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { getAccount, newToken, renameAccount, updateAccount } from '#lib/server/accounts.ts';
import { SECTIONS, setVisibility } from '#lib/server/visibility.ts';
import type { Section } from '#lib/server/accountRoute.ts';

// Matches the "Showing top N of M" treatment elsewhere: a real export can have a couple hundred
// unmatched beans, and rendering every one buries the rest of the page.
const UNMATCHED_BEAN_LIMIT = 20;

// The browser's list of zones is not the server's: the page renders this one (UTC is always offered).
const timeZones = (...extra: string[]) => [...new Set(['UTC', ...Intl.supportedValuesOf('timeZone'), ...extra].filter((z) => z !== 'browser'))];

// The sign-in and security block: any signed-in account sees its own.
function securityData(locals: App.Locals, url: URL) {
  const shared = getSharedDb();
  const a = locals.account && getAccount(shared, locals.account.id);
  if (!a) return null;
  const d = url.searchParams.get('discord');
  return {
    username: a.username, role: a.role, hasPassword: !!a.passwordHash, discordLinked: !!a.discordId, discordConfigured: discordConfigured(),
    discord: d === 'linked' || d === 'taken' || d === 'failed' || d === 'reauth' ? (d as 'linked' | 'taken' | 'failed' | 'reauth') : null,
    totpOn: !!a.totpSecret, canTurnOffTotp: canTurnOffTotp(a),
    devices: listSessions(shared, a.id).map((s) => ({
      id: s.id, device: s.device, method: s.method, ip: s.ip, location: s.location,
      lastSeenAt: new Date(s.lastSeenAt).toISOString(), current: s.id === locals.sessionId
    }))
  };
}

export const load: PageServerLoad = ({ locals, url, params }) => {
  params.username; // rerun when the account in the url changes
  if (!locals.account) redirect(303, `/login?redirectTo=${encodeURIComponent(url.pathname + url.search)}`);
  if (!locals.canEdit) error(403, 'This section is private');
  const security = securityData(locals, url);
  const db = getDb();
  const owner = getAccount(getSharedDb(), locals.account.id); // canEdit: the signed-in account is the page's account
  // Without ORIGIN, adapter-node builds url.origin from the Host header, so each domain shows its own URL.
  return { owner: true as const, security, status: uploadStatus(db), recipes: { saved: listRecipes(db).length, groups: discoverGroups(db).length }, lastImportedAt: lastImportedAt(db), doses: getBrewDoses(db), ratios: getBrewRatios(db), uploadUrl: url.origin + '/', username: owner?.username ?? null, hasUploadKey: !!owner?.uploadKeyHash,
    visibility: owner?.visibility ?? 'private', publicSections: (owner?.publicSections ?? '').split(',').filter(Boolean),
    householdSize: getHouseholdSize(db),
    settings: { brewingZone: getBrewingZone(db), displayZone: getDisplayZone(db), dateFormat: getDateFormat(db), defaultCaffeine: getDefaultCaffeine(db) },
    zones: timeZones(getBrewingZone(db), getDisplayZone(db)), // a stored zone Node doesn't list still shows
    unmatchedBeans: { beans: getUnmatchedBeanConquerorBeans(db, UNMATCHED_BEAN_LIMIT), total: countUnmatchedBeanConquerorBeans(db) },
    warnings: importWarnings(db),
    waterWarnings: waterWarnings(db),
    linkableCoffees: getLinkableCoffees(db),
    roastLevels: getRoastLevels(db),
    roasters: getDistinctFieldValues(db, 'roaster'),
    origins: getDistinctFieldValues(db, 'origin'),
    processingMethods: getDistinctFieldValues(db, 'processing'),
    roasterImages: getRoasterImages(db),
    restHistory: getFillHistory(db),
    subscriptions: getSubscriptionOptions(db)
  };
};

// Security actions work on the signed-in account itself, owner or not.
function me(locals: App.Locals) {
  const a = locals.account && getAccount(getSharedDb(), locals.account.id);
  if (!a) error(401, 'Unauthorized');
  return a;
}
const bad = (sec: string) => fail(400, { sec });
const MIN_PASSWORD = 12;
const REAUTH_MESSAGE = 'For your security, sign in again to do this.';

export const actions: Actions = {
  setPassword: async ({ request, locals, getClientAddress }) => {
    const a = me(locals);
    const f = await request.formData();
    const [current, password, confirm] = ['current', 'password', 'confirm'].map((k) => String(f.get(k) ?? ''));
    if (a.passwordHash) {
      const r = await attemptLogin(resolveClientIp(request, getClientAddress), () => verifyPassword(current, a.passwordHash!));
      if (!r.ok) return r.reason === 'locked' ? fail(429, { sec: 'Too many attempts. Try again later.' }) : bad('Current password is wrong');
    } else if (!isRecentSignIn(getSharedDb(), locals.sessionId)) return bad(REAUTH_MESSAGE);
    if (password.length < MIN_PASSWORD) return bad(`Use at least ${MIN_PASSWORD} characters`);
    if (password !== confirm) return bad('The two passwords differ');
    const db = getSharedDb();
    updateAccount(db, a.id, { passwordHash: hashPassword(password) });
    db.prepare(`DELETE FROM sessions WHERE account_id = ? AND id IS NOT ?`).run(a.id, locals.sessionId);
    return { secDone: 'Password saved' };
  },
  removePassword: ({ locals }) => {
    const a = me(locals);
    if (!isRecentSignIn(getSharedDb(), locals.sessionId)) return bad(REAUTH_MESSAGE);
    if (!a.discordId) return bad('Link Discord before removing the password');
    updateAccount(getSharedDb(), a.id, { passwordHash: null });
    return { secDone: 'Password removed' };
  },
  rename: async ({ request, locals }) => {
    const a = me(locals);
    if (!isRecentSignIn(getSharedDb(), locals.sessionId)) return fail(400, { renameError: REAUTH_MESSAGE });
    const name = String((await request.formData()).get('username') ?? '').trim().toLowerCase();
    const problem = renameAccount(getSharedDb(), a.id, name);
    if (problem) return fail(400, { renameError: problem });
    redirect(303, `/users/${name}/account`);
  },
  visibility: async ({ request, locals }) => {
    const a = me(locals);
    const f = await request.formData();
    const v = String(f.get('visibility'));
    const sections = f.getAll('section').map(String);
    if ((v !== 'public' && v !== 'private') || sections.some((s) => !SECTIONS.includes(s as Section))) return fail(400, { visError: 'Could not save visibility' });
    setVisibility(getSharedDb(), a.id, v, sections as Section[]);
    return { visSaved: true as const };
  },
  unlinkDiscord: ({ locals }) => {
    const a = me(locals);
    if (!isRecentSignIn(getSharedDb(), locals.sessionId)) return bad(REAUTH_MESSAGE);
    if (!a.passwordHash) return bad('Set a password before unlinking Discord');
    updateAccount(getSharedDb(), a.id, { discordId: null });
    return { secDone: 'Discord unlinked' };
  },
  turnOffTotp: async ({ request, locals, getClientAddress }) => {
    const a = me(locals);
    const db = getSharedDb();
    if (!a.totpSecret) return bad('Two-step sign-in is already off');
    if (!canTurnOffTotp(a)) return bad('Remove the password before turning off two-step sign-in');
    const code = String((await request.formData()).get('code') ?? '');
    const r = await attemptLogin(resolveClientIp(request, getClientAddress), async () => verifyCode(db, a, code));
    if (!r.ok) return r.reason === 'locked' ? fail(429, { sec: 'Too many attempts. Try again later.' }) : bad('That code did not work');
    disableTotp(db, a.id);
    return { secDone: 'Two-step sign-in is off' };
  },
  signOutSession: async (event) => {
    const a = me(event.locals);
    const id = Number((await event.request.formData()).get('sessionId'));
    if (id === event.locals.sessionId) {
      endSession(event);
      redirect(303, '/login');
    }
    signOutSession(getSharedDb(), a.id, id);
    return { secDone: 'Signed out' };
  },
  signOutEverywhere: ({ locals, cookies }) => {
    const a = me(locals);
    const db = getSharedDb();
    signOutEverywhere(db, a.id);
    clearTrustedDevices(db, a.id);
    cookies.delete(SESSION_COOKIE_NAME, cookieOpts);
    redirect(303, '/login');
  },
  newUploadKey: ({ locals }) => {
    requireOwner(locals);
    if (!locals.account) return fail(400, { uploadKeyError: 'No account to attach a key to' });
    const { token, hash } = newToken();
    updateAccount(getSharedDb(), locals.account.id, { uploadKeyHash: hash });
    return { uploadKey: token };
  },
  importBeanConqueror: async ({ request, locals }) => {
    requireOwner(locals);
    const formData = await request.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return fail(400, { importError: 'No file uploaded' });
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return fail(400, { importError: 'That file is over 20 MB. Upload Beanconqueror.zip (the regular export).' });
    }
    // Parse errors carry an admin-readable message (bad zip, changed format), so
    // they surface as a clean 400 rather than a 500.
    let parsed;
    try {
      parsed = parseBeanConquerorJson(await readBeanConquerorZip(await file.arrayBuffer()));
    } catch (err) {
      return fail(400, { importError: err instanceof Error ? err.message : 'Could not parse that Bean Conqueror export' });
    }
    const db = getDb();
    const changes = importBeanConquerorData(db, parsed);
    linkMarks(db);
    queueReadings(db).catch((e) => console.error('pour readings failed', e));
    return { success: true as const, changes };
  },
  create: async ({ request, locals }) => {
    requireOwner(locals);
    // The Create modal from "Not yet tracked" sends beanconqueror_id: link it too.
    const db = getDb();
    const result = handleCoffeeCreateAndLink(db, await request.formData());
    void queueFillMissing(db); // a new image → its backdrop fill, in the background
    return result;
  },
  linkBeanConqueror: async ({ request, locals }) => {
    requireOwner(locals);
    const formData = await request.formData();
    const beanId = formData.get('beanId');
    const coffeeId = Number(formData.get('coffeeId'));
    if (typeof beanId !== 'string' || !beanId) {
      return fail(400, { error: 'Missing bean id' });
    }
    if (!Number.isInteger(coffeeId) || coffeeId <= 0) {
      return fail(400, { error: 'Choose a coffee to link' });
    }
    try {
      linkBeanConquerorBean(getDb(), beanId, coffeeId);
    } catch (err) {
      if (err instanceof BeanLinkError) return fail(400, { error: err.message });
      throw err;
    }
    return { success: true as const };
  },
  dismissBeanConqueror: async ({ request, locals }) => {
    requireOwner(locals);
    const id = (await request.formData()).get('id');
    if (typeof id !== 'string' || !id) {
      return fail(400, { error: 'Missing bean id' });
    }
    dismissBeanConquerorBean(getDb(), id);
    return { success: true as const };
  },
  acceptWaterWarning: async ({ request, locals }) => {
    requireOwner(locals);
    const id = (await request.formData()).get('id');
    if (typeof id !== 'string' || !id) return fail(400, { error: 'Missing water id' });
    acceptWaterWarning(getDb(), id);
    return { success: true as const };
  },
  // Undo of an accepted water warning.
  unacceptWaterWarning: async ({ request, locals }) => {
    requireOwner(locals);
    const id = (await request.formData()).get('id');
    if (typeof id !== 'string' || !id) return fail(400, { error: 'Missing water id' });
    unacceptWaterWarning(getDb(), id);
    return { success: true as const };
  },
  // Undo of a dismissal.
  undismissBeanConqueror: async ({ request, locals }) => {
    requireOwner(locals);
    const id = (await request.formData()).get('id');
    if (typeof id !== 'string' || !id) return fail(400, { error: 'Missing bean id' });
    undismissBeanConquerorBean(getDb(), id);
    return { success: true as const };
  },
  // Undo of a Link (the coffee page's unlink is slug-keyed).
  unlinkBeanConqueror: async ({ request, locals }) => {
    requireOwner(locals);
    const coffeeId = Number((await request.formData()).get('coffeeId'));
    if (!Number.isInteger(coffeeId) || !unlinkBeanConquerorBean(getDb(), coffeeId)) return fail(400, { error: 'Nothing to unlink' });
    return { success: true as const };
  },
  updateHouseholdSize: async ({ request, locals }) => {
    requireOwner(locals);
    const n = Number((await request.formData()).get('householdSize'));
    try {
      setHouseholdSize(getDb(), n);
    } catch (err) {
      if (err instanceof InvalidHouseholdSizeError) {
        return fail(400, { error: 'Household size must be a whole number from 1 to 20' });
      }
      throw err;
    }
    return { success: true as const };
  },
  setBrewingZone: (e) => saveSetting(e, 'brewingZone', setBrewingZone),
  setDisplayZone: (e) => saveSetting(e, 'displayZone', setDisplayZone),
  setDateFormat: (e) => saveSetting(e, 'dateFormat', setDateFormat),
  setDefaultCaffeine: (e) => saveSetting(e, 'defaultCaffeine', setDefaultCaffeine),
  addDose: (e) => editList(e, 'doses', 'add'),
  removeDose: (e) => editList(e, 'doses', 'remove'),
  addRatio: (e) => editList(e, 'ratios', 'add'),
  removeRatio: (e) => editList(e, 'ratios', 'remove')
};

async function editList({ request, locals }: RequestEvent, name: 'doses' | 'ratios', op: 'add' | 'remove') {
  requireOwner(locals);
  const error = editBrewList(getDb(), name, op, String((await request.formData()).get('value') ?? ''));
  return error ? fail(400, { listError: error, list: name }) : { listSaved: true as const };
}

// One select's save: the form field is named `value`; an unknown value is a 400 (the setters validate).
async function saveSetting({ request, locals }: RequestEvent, name: string, set: (db: ReturnType<typeof getDb>, v: string) => void) {
  requireOwner(locals);
  const v = String((await request.formData()).get('value') ?? '');
  try {
    set(getDb(), v);
  } catch (err) {
    if (err instanceof InvalidTimeZoneError || err instanceof InvalidSettingError) return fail(400, { settingError: `Unknown ${name} value`, setting: name });
    throw err;
  }
  return { settingSaved: true as const };
}
