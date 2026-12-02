import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad, RequestEvent } from './$types';
import {
  getDb, getBrewingZone, setBrewingZone, InvalidTimeZoneError, getDateFormat, setDateFormat, getHouseholdSize, setHouseholdSize,
  InvalidHouseholdSizeError, getDefaultCaffeine, setDefaultCaffeine, InvalidSettingError
} from '#lib/server/db.ts';
import { requireOwner } from '#lib/server/auth.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { getAccount } from '#lib/server/accounts.ts';
import { SECTIONS, setVisibility } from '#lib/server/visibility.ts';
import type { Section } from '#lib/server/accountRoute.ts';
import { SETUP_STEPS, markStep, nextStep, parseStep, setupDone, type SetupStep } from '#lib/server/setup.ts';
import { bqUpload } from '#lib/server/bqUpload.ts';
import { handleCoffeeCreate } from '#lib/server/coffeeFormActions.ts';
import { queueFillMissing } from '#lib/server/imageFills.ts';
import { getDistinctFieldValues, getFillHistory } from '#lib/server/coffees.ts';
import { getRoasterImages } from '#lib/server/roasterImages.ts';
import { getRoastLevels } from '#lib/server/roastLevels.ts';
import { getSubscriptionOptions } from '#lib/server/subscriptions.ts';

// The browser's list of zones is not the server's: the page renders this one (UTC is always offered).
const timeZones = (...extra: string[]) => [...new Set(['UTC', ...Intl.supportedValuesOf('timeZone'), ...extra])];

const ownAccount = (locals: App.Locals) => {
  const a = locals.account && getAccount(getSharedDb(), locals.account.id);
  if (!a) error(401, 'Unauthorized');
  return a;
};
const stepUrl = (username: string, step: SetupStep | null) => `/users/${username}/${step ? `setup?step=${step}` : 'coffees'}`;

export const load: PageServerLoad = ({ locals, url, params }) => {
  params.username; // rerun when the account in the url changes
  requireOwner(locals);
  const db = getDb();
  const done = setupDone(db);
  const first = nextStep(db);
  if (!done || !first) redirect(303, `/users/${params.username}/coffees`);
  const a = ownAccount(locals);
  const step = parseStep(url.searchParams.get('step')) ?? first;
  // Steps 3-6 the user may go back to: done ones and those before the current one.
  const at = SETUP_STEPS.indexOf(step);
  const links: Record<number, string> = {};
  SETUP_STEPS.forEach((s, i) => { if (s !== step && (done.includes(s) || i < at)) links[i + 3] = `/users/${params.username}/setup?step=${s}`; });
  return {
    links, back: at > 0 ? `/users/${params.username}/setup?step=${SETUP_STEPS[at - 1]}` : null,
    step, n: (SETUP_STEPS.indexOf(step) + 3) as 3 | 4 | 5 | 6, done,
    visibility: a.visibility as 'public' | 'private', sections: a.publicSections.split(',').filter(Boolean),
    dateFormat: getDateFormat(db), householdSize: getHouseholdSize(db), defaultCaffeine: getDefaultCaffeine(db),
    zone: getBrewingZone(db), zones: timeZones(getBrewingZone(db)),
    passwordOnly: !!a.passwordHash && !a.discordId,
    coffeeForm: {
      roastLevels: getRoastLevels(db), roasters: getDistinctFieldValues(db, 'roaster'), origins: getDistinctFieldValues(db, 'origin'),
      processingMethods: getDistinctFieldValues(db, 'processing'), roasterImages: getRoasterImages(db), restHistory: getFillHistory(db),
      subscriptions: getSubscriptionOptions(db)
    }
  };
};

// Save done: mark the step and go to the next open one (coffees when none).
function finish({ params }: RequestEvent, step: SetupStep): never {
  const db = getDb();
  markStep(db, step);
  redirect(303, stepUrl(params.username!, nextStep(db)));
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
  // Stays on the step to show what was read; its Next link goes on.
  import: async (e) => {
    guard(e);
    const db = getDb();
    const r = await bqUpload(db, (await e.request.formData()).get('file'));
    if (!r.ok) return fail(400, { error: r.error });
    markStep(db, 'import');
    return { changes: r.changes, next: stepUrl(e.params.username!, nextStep(db)) };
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
    finish(e, step);
  }
};
