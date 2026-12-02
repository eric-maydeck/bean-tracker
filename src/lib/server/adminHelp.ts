import type { DatabaseSync } from 'node:sqlite';
import { updateAccount } from './accounts.ts';
import { InvalidSettingError } from './db.ts';

// "Let an admin help" (settings 3.4): accounts.help_until is epoch ms, like created_at. Past it counts as off.
export const HELP_LENGTHS = ['1h', '24h', '7d', 'always'] as const;
export type HelpLength = (typeof HELP_LENGTHS)[number];

const HOUR = 3_600_000;
const MS: Record<Exclude<HelpLength, 'always'>, number> = { '1h': HOUR, '24h': 24 * HOUR, '7d': 7 * 24 * HOUR };
export const HELP_ALWAYS = 8_640_000_000_000_000; // the max JS date: no extra column for "no end"

/** null clears. Setting it again (any length) restarts the window from `now`. */
export function setHelpWindow(db: DatabaseSync, accountId: number, length: HelpLength | null, now = Date.now()): void {
  if (length !== null && !HELP_LENGTHS.includes(length)) throw new InvalidSettingError(`unknown help length: ${length}`);
  const until = length === null ? null : length === 'always' ? HELP_ALWAYS : now + MS[length];
  updateAccount(db, accountId, { helpUntil: until });
}

/** The length that fits a stored window: 'always', else the smallest length covering the time left (the select shows what was saved). */
export function currentHelpLength(helpUntil: number, now = Date.now()): HelpLength {
  if (helpUntil >= HELP_ALWAYS) return 'always';
  return (['1h', '24h', '7d'] as const).find((l) => MS[l] >= helpUntil - now) ?? '7d';
}

export const helpActive = (a: { helpUntil: number | null }, now = Date.now()): boolean => a.helpUntil !== null && a.helpUntil > now;

/** Trimmed, up to 40 characters; empty clears it (the username shows instead). */
export function setDisplayName(db: DatabaseSync, accountId: number, raw: string): void {
  const name = raw.trim();
  if (name.length > 40) throw new InvalidSettingError('display name is over 40 characters');
  updateAccount(db, accountId, { displayName: name || null });
}
