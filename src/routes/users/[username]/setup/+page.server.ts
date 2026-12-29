import { error, fail, isActionFailure, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad, RequestEvent } from './$types';
import {
  getDb, getBrewingZone, setBrewingZone, InvalidTimeZoneError, getDateFormat, setDateFormat, getHouseholdSize, setHouseholdSize,
  InvalidHouseholdSizeError, getDefaultCaffeine, setDefaultCaffeine, InvalidSettingError
} from '#lib/server/db.ts';
import { requireOwner } from '#lib/server/auth.ts';
import { auditActor } from '#lib/server/adminRules.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { getAccount, renameAccount, updateAccount } from '#lib/server/accounts.ts';
import { SECTIONS, setVisibility } from '#lib/server/visibility.ts';
import type { Section } from '#lib/server/accountRoute.ts';
import { SETUP_STEPS, markSeen, markStep, nextStep, openAfter, openSteps, parseStep, setupDone, setupSeen, stepUrl, type SetupStep } from '#lib/server/setup.ts';
import { reviewQuery } from '#lib/reviewUrl.ts';
import { zoneOptions } from '#lib/timeZones.ts';
import { setPasswordAction } from '#lib/server/accountPage.ts';
import { discordConfigured } from '#lib/server/discord.ts';
import { bqUpload, getReviewFirst, setReviewFirst } from '#lib/server/bqUpload.ts';
import { handleCoffeeCreate } from '#lib/server/coffeeFormActions.ts';
import { queueFillMissing } from '#lib/server/imageFills.ts';
import { getDistinctFieldValues, getFillHistory } from '#lib/server/coffees.ts';
import { getRoasterImages } from '#lib/server/roasterImages.ts';
import { getRoastLevels } from '#lib/server/roastLevels.ts';
import { getSubscriptionOptions } from '#lib/server/subscriptions.ts';


const ownAccount = (locals: App.Locals) => {
  const a = locals.account && getAccount(getSharedDb(), locals.account.id);
  if (!a) error(401, 'Unauthorized');
  return a;
};

export const load: PageServerLoad = ({ locals, url, params }) => {
  params.username; // rerun when the account in the url changes
  requireOwner(locals);
  const db = getDb();
  const done = setupDone(db);
  const first = nextStep(db);
  if (!done || !first) redirect(303, `/users/${params.username}/coffees`);
  const a = ownAccount(locals);
  // 'signin' and 'name' are steps 1 and 2 revisited: not wizard steps, so progress and nextStep ignore them.
  const q = url.searchParams.get('step');
  const step: SetupStep | 'signin' | 'name' = q === 'signin' ? 'signin' : q === 'name' ? 'name' : (parseStep(q) ?? first);
  const at = SETUP_STEPS.indexOf(step as SetupStep);
  if (at >= 0) markSeen(db, step as SetupStep);
  // Steps the user may go to: 1 and 2 always, then done, opened and earlier ones (never the current).
  const base = `/users/${params.username}/setup?step=`;
  const seen = setupSeen(db);
  const links: Record<number, string> = { 1: `${base}signin`, 2: `${base}name` };
  SETUP_STEPS.forEach((s, i) => { if (s !== step && (done.includes(s) || seen.includes(s) || i < at)) links[i + 3] = `${base}${s}`; });
  const d = url.searchParams.get('discord');
  return {
    links, back: at > 0 ? `${base}${SETUP_STEPS[at - 1]}` : at === 0 ? `${base}name` : step === 'name' ? `${base}signin` : null,
    // Saving here leaves the wizard (no open step after this one): the button says Finish.
    last: at >= 0 && !openSteps(db).some((s) => SETUP_STEPS.indexOf(s) > at),
    step, n: (step === 'signin' ? 1 : step === 'name' ? 2 : at + 3) as 1 | 2 | 3 | 4 | 5 | 6, done, username: a.username, displayName: a.displayName ?? '',
    discordConfigured: discordConfigured(), discordLinked: !!a.discordId, hasPassword: !!a.passwordHash,
    discord: d === 'linked' || d === 'taken' || d === 'failed' || d === 'reauth' ? (d as 'linked' | 'taken' | 'failed' | 'reauth') : null,
    visibility: a.visibility as 'public' | 'private', sections: a.publicSections.split(',').filter(Boolean),
    dateFormat: getDateFormat(db), householdSize: getHouseholdSize(db), defaultCaffeine: getDefaultCaffeine(db),
    zone: getBrewingZone(db), zones: zoneOptions(getBrewingZone(db)),
    passwordOnly: !!a.passwordHash && !a.discordId,
    reviewFirst: getReviewFirst(db),
    coffeeForm: {
      roastLevels: getRoastLevels(db), roasters: getDistinctFieldValues(db, 'roaster'), origins: getDistinctFieldValues(db, 'origin'),
      processingMethods: getDistinctFieldValues(db, 'processing'), roasterImages: getRoasterImages(db), restHistory: getFillHistory(db),
      subscriptions: getSubscriptionOptions(db)
    }
  };
};

// Save done: mark the step and go to the next open one.
function finish({ params }: RequestEvent, step: SetupStep): never {
  const db = getDb();
  markStep(db, step);
  redirect(303, stepUrl(params.username!, openAfter(db, step)));
}

// Actions only make sense mid-wizard: any other account is sent to its coffees.
function guard({ locals, params }: RequestEvent) {
  requireOwner(locals);
  if (setupDone(getDb()) === null) redirect(303, `/users/${params.username}/coffees`);
}

export const actions: Actions = {
  privacy: async (e) => {
    guard(e);
    const a = ownAccount(e.locals);
    const f = await e.request.formData();
    const v = String(f.get('visibility'));
    const sections = f.getAll('section').map(String);
    // Same rules as the account page, plus: Public with nothing checked would show nothing.
    if ((v !== 'public' && v !== 'private') || sections.some((s) => !SECTIONS.includes(s as Section)) || (v === 'public' && !sections.length))
      return fail(400, { error: v === 'public' && !sections.length ? 'Check at least one section to make public.' : 'Could not save visibility' });
    setVisibility(getSharedDb(), a.id, v, sections as Section[]);
    finish(e, 'privacy');
  },
  // The sign-in step's "Set a password": the Sign-in and security page's own action.
  password: async (e) => {
    guard(e);
    const r = await setPasswordAction(e);
    if (isActionFailure(r)) {
      const d = r.data as unknown as { sec?: string; pwError?: string };
      return fail(r.status, d.pwError ? { pwError: d.pwError } : { error: d.sec });
    }
    return { passwordSet: true as const };
  },
  // Step 2 again: the same rules as /signup; the first name is not held or rate-limited.
  name: async (e) => {
    guard(e);
    if (!openSteps(getDb()).length) redirect(303, `/users/${e.params.username}/coffees`);
    const a = ownAccount(e.locals);
    const f = await e.request.formData();
    const username = String(f.get('username') ?? '').trim().toLowerCase();
    const displayName = String(f.get('displayName') ?? '').trim() || null;
    const problem = renameAccount(getSharedDb(), a.id, username, { hold: false });
    if (problem) return fail(400, { error: problem, username, displayName: displayName ?? '' });
    updateAccount(getSharedDb(), a.id, { displayName });
    redirect(303, `/users/${username}/setup?step=privacy`);
  },
  basics: async (e) => {
    guard(e);
    const f = await e.request.formData();
    const db = getDb();
    // All four or none: each setter is the source of truth for its range, so save inside a savepoint and undo on a throw.
    const zone = String(f.get('zone') ?? ''), dateFormat = String(f.get('dateFormat') ?? ''), caffeine = String(f.get('defaultCaffeine') ?? '');
    const size = Number(f.get('householdSize'));
    db.exec('SAVEPOINT basics');
    try {
      setBrewingZone(db, zone); setDateFormat(db, dateFormat); setHouseholdSize(db, size); setDefaultCaffeine(db, caffeine);
      db.exec('RELEASE basics');
    } catch (err) {
      db.exec('ROLLBACK TO basics');
      db.exec('RELEASE basics');
      if (err instanceof InvalidTimeZoneError) return fail(400, { error: 'Unknown time zone' });
      if (err instanceof InvalidHouseholdSizeError) return fail(400, { error: 'Household size must be a whole number from 1 to 20' });
      if (err instanceof InvalidSettingError) return fail(400, { error: err.message.startsWith('unknown date') ? 'Unknown date format' : 'Unknown caffeine filter' });
      throw err;
    }
    finish(e, 'basics');
  },
  // Bags to review go to the review page, which carries the wizard on. Otherwise stays on the step to show what was read.
  import: async (e) => {
    guard(e);
    const db = getDb();
    const f = await e.request.formData();
    const review = f.has('review');
    const actor = auditActor(e.locals)?.username ?? null;
    const r = await bqUpload(db, f.get('file'), { actor, review });
    if (!r.ok) return fail(400, { error: r.error });
    setReviewFirst(db, review);
    markStep(db, 'import');
    // A failed keep is only said here, so it stays on this step.
    if (review && r.changes.untracked.total > 0 && r.kept !== 'failed') {
      redirect(303, `/users/${e.params.username}/account/bean-conqueror/review${reviewQuery({ q: '', from: 'setup' })}`);
    }
    return { changes: r.changes, auto: r.auto, kept: r.kept, next: stepUrl(e.params.username!, openAfter(db, 'import')) };
  },
  create: async (e) => {
    guard(e);
    const db = getDb();
    const r = handleCoffeeCreate(db, await e.request.formData());
    if (!('id' in r)) return r;
    void queueFillMissing(db);
    finish(e, 'coffee');
  },
  skip: async (e) => {
    guard(e);
    const step = parseStep(String((await e.request.formData()).get('step')));
    if (!step) return fail(400, { error: 'Unknown step' });
    // Import and coffee are optional: skipping finishes them. Privacy and basics stay open; go to the step after this one.
    if (step === 'import' || step === 'coffee') markStep(getDb(), step);
    redirect(303, stepUrl(e.params.username!, SETUP_STEPS[SETUP_STEPS.indexOf(step) + 1] ?? null));
  }
};
