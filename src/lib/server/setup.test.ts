import { describe, it, expect } from 'vitest';
import { createDb, getHouseholdSize } from './db.ts';
import { SETUP_STEPS, parseStep, startSetup, setupDone, markStep, nextStep, setupIncomplete, markSeen, setupSeen, openSteps, dismissSetup, stepLabel } from './setup.ts';

describe('setup progress', () => {
  it('parseStep is case-insensitive and rejects unknowns', () => {
    expect(parseStep('Privacy')).toBe('privacy');
    expect(parseStep('x')).toBeNull();
    expect(parseStep(null)).toBeNull();
  });

  it('an account without the key is not a wizard account', () => {
    const db = createDb(':memory:');
    expect(setupDone(db)).toBeNull();
    expect(nextStep(db)).toBeNull();
    expect(setupIncomplete(db)).toBe(false);
  });

  it('startSetup begins at privacy', () => {
    const db = createDb(':memory:');
    startSetup(db);
    expect(setupDone(db)).toEqual([]);
    expect(getHouseholdSize(db)).toBe(1);
    expect(nextStep(db)).toBe('privacy');
    expect(setupIncomplete(db)).toBe(true);
  });

  it('markStep is idempotent and keeps step order', () => {
    const db = createDb(':memory:');
    startSetup(db);
    markStep(db, 'basics');
    markStep(db, 'basics');
    markStep(db, 'privacy');
    expect(setupDone(db)).toEqual(['privacy', 'basics']);
    expect(nextStep(db)).toBe('import');
  });

  it('markStep leaves a non-wizard account alone', () => {
    const db = createDb(':memory:');
    markStep(db, 'privacy');
    expect(setupDone(db)).toBeNull();
  });

  it('all steps done completes setup', () => {
    const db = createDb(':memory:');
    startSetup(db);
    for (const s of SETUP_STEPS) markStep(db, s);
    expect(nextStep(db)).toBeNull();
    expect(setupIncomplete(db)).toBe(false);
  });

  it('markSeen records opened steps for a wizard account and ignores others', () => {
    const db = createDb(':memory:');
    markSeen(db, 'basics');
    expect(setupSeen(db)).toEqual([]);
    startSetup(db);
    markSeen(db, 'import'); markSeen(db, 'basics'); markSeen(db, 'import');
    expect(setupSeen(db)).toEqual(['basics', 'import']);
    expect(setupDone(db)).toEqual([]); // separate from done
  });

  it('openSteps lists the unfinished steps, empty for a non-wizard account', () => {
    const db = createDb(':memory:');
    expect(openSteps(db)).toEqual([]);
    startSetup(db);
    markStep(db, 'basics');
    expect(openSteps(db)).toEqual(['privacy', 'import', 'coffee']);
    expect(openSteps(db).map(stepLabel)).toEqual(['Privacy', 'Import from BQ', 'Add a coffee']);
  });

  it('dismissSetup hides the nudge but keeps the steps open; startSetup clears it', () => {
    const db = createDb(':memory:');
    startSetup(db);
    dismissSetup(db);
    expect(setupIncomplete(db)).toBe(false);
    expect(openSteps(db)).toHaveLength(4);
    expect(nextStep(db)).toBe('privacy');
    startSetup(db);
    expect(setupIncomplete(db)).toBe(true);
  });
});
