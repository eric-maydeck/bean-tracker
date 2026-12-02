import type { DatabaseSync } from 'node:sqlite';
import { setHouseholdSize } from './db.ts';

// Progress through the new-account setup wizard, kept in the account db's app_meta.
export const SETUP_STEPS = ['privacy', 'basics', 'import', 'coffee'] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

const KEY = 'setup_steps';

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

export const setupIncomplete = (db: DatabaseSync): boolean => nextStep(db) !== null;
