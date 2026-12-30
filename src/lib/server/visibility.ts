import type { DatabaseSync } from 'node:sqlite';
import type { Section } from './accountRoute.ts';

export const SECTIONS: readonly Section[] = ['coffees', 'stats', 'recaps', 'recipes', 'water', 'gear', 'pick'];

/** Sections this viewer can open: everything for canSeePrivate; else nothing on a Private account, else the checked ones. */
export function visibleSections(acct: { visibility: string; publicSections: string }, viewer: { canSeePrivate: boolean }): Set<Section> {
  if (viewer.canSeePrivate) return new Set(SECTIONS);
  if (acct.visibility !== 'public') return new Set();
  return new Set(SECTIONS.filter((s) => acct.publicSections.split(',').includes(s)));
}

/** Must gear names and grind settings be left out for this viewer? The one rule for gear shown outside the Gear section (#318). Fails closed without a target. */
export const gearHidden = (locals: Pick<App.Locals, 'target'>): boolean => !locals.target?.visible.has('gear');

/** The one visibility setter (the account page and #156's admin page both call it). */
export function setVisibility(db: DatabaseSync, accountId: number, visibility: 'public' | 'private', sections: Section[]): void {
  if (visibility !== 'public' && visibility !== 'private') throw new Error(`bad visibility: ${visibility}`);
  const bad = sections.find((s) => !SECTIONS.includes(s));
  if (bad) throw new Error(`unknown section: ${bad}`);
  db.prepare(`UPDATE accounts SET visibility = ?, public_sections = ? WHERE id = ?`).run(visibility, SECTIONS.filter((s) => sections.includes(s)).join(','), accountId);
}
