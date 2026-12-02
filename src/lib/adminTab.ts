import { pickOne, type ReadParams } from './pageUrlState.ts';

export const ADMIN_TABS = ['accounts', 'site', 'log'] as const;
export type AdminTab = (typeof ADMIN_TABS)[number];

export const parseAdminTab = (p: ReadParams): AdminTab => pickOne(p, 'tab', ADMIN_TABS) ?? 'accounts';

/** The Log tab's paging cursor: an audit entry id, or undefined for the newest page. */
export function parseAdminBefore(p: ReadParams): number | undefined {
  const n = Number(p.get('before'));
  return Number.isInteger(n) && n > 0 ? n : undefined;
}
