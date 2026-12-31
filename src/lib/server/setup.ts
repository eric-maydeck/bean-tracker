import type { DatabaseSync } from 'node:sqlite';
import { setHouseholdSize } from './db.ts';
import { STEP_LABELS } from '../setupSteps.ts';

// Progress through the new-account setup wizard, kept in the account db's app_meta.
export const SETUP_STEPS = ['privacy', 'basics', 'import', 'coffee'] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

const KEY = 'setup_steps';
const DISMISSED_KEY = 'setup_dismissed';

export function parseStep(v: string | null): SetupStep | null {
  const s = v?.toLowerCase();
  return SETUP_STEPS.find((x) => x === s) ?? null;
}

const write = (db: DatabaseSync, value: string) =>
  db
    .prepare(`INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .run(KEY, value);

// A new account starts at one person; the household default (2) stays for the owner's existing data.
export function startSetup(db: DatabaseSync): void {
  write(db, '');
  db.prepare(`DELETE FROM app_meta WHERE key IN ('setup_seen', ?)`).run(DISMISSED_KEY);
  setHouseholdSize(db, 1);
}

// Finished (saved or skipped) steps; null means not a wizard account.
export function setupDone(db: DatabaseSync): SetupStep[] | null {
  const row = db.prepare(`SELECT value FROM app_meta WHERE key = ?`).get(KEY) as { value: string } | undefined;
  if (!row) return null;
  return SETUP_STEPS.filter((s) => row.value.split(',').includes(s));
}

export function markStep(db: DatabaseSync, step: SetupStep): void {
  const current = setupDone(db);
  if (current === null) return; // not a wizard account: never enlist it
  const done = new Set(current).add(step);
  write(db, SETUP_STEPS.filter((s) => done.has(s)).join(','));
}

export function nextStep(db: DatabaseSync): SetupStep | null {
  const done = setupDone(db);
  return done ? (SETUP_STEPS.find((s) => !done.includes(s)) ?? null) : null;
}

// Steps not finished yet (empty for a non-wizard account).
export const openSteps = (db: DatabaseSync): SetupStep[] => {
  const done = setupDone(db);
  return done ? SETUP_STEPS.filter((s) => !done.includes(s)) : [];
};

// The next open step after this one (a skipped earlier step is not revisited), null when none.
export const openAfter = (db: DatabaseSync, step: SetupStep): SetupStep | null =>
  openSteps(db).find((s) => SETUP_STEPS.indexOf(s) > SETUP_STEPS.indexOf(step)) ?? null;

export const stepUrl = (username: string, step: SetupStep | null): string => `/users/${username}/${step ? `setup?step=${step}` : 'coffees'}`;

export const stepLabel = (s: SetupStep): string => STEP_LABELS[SETUP_STEPS.indexOf(s) + 2];

// "Not now" on the account overview's Finish setting up; the steps stay open, and startSetup clears it.
export const dismissSetup = (db: DatabaseSync): void => {
  db.prepare(`INSERT INTO app_meta (key, value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value = '1'`).run(DISMISSED_KEY);
};

export const setupIncomplete = (db: DatabaseSync): boolean =>
  openSteps(db).length > 0 && !db.prepare(`SELECT 1 FROM app_meta WHERE key = ?`).get(DISMISSED_KEY);

// Steps the user has opened (so they stay reachable from the step header), kept beside setup_steps.
const SEEN_KEY = 'setup_seen';

export function setupSeen(db: DatabaseSync): SetupStep[] {
  const row = db.prepare(`SELECT value FROM app_meta WHERE key = ?`).get(SEEN_KEY) as { value: string } | undefined;
  return SETUP_STEPS.filter((s) => row?.value.split(',').includes(s));
}

export function markSeen(db: DatabaseSync, step: SetupStep): void {
  if (setupDone(db) === null) return; // not a wizard account
  const seen = new Set(setupSeen(db)).add(step);
  db.prepare(`INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .run(SEEN_KEY, SETUP_STEPS.filter((s) => seen.has(s)).join(','));
}
