import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { updateAccount } from '#lib/server/accounts.ts';
import { canChangeRole } from '#lib/server/adminRules.ts';
import { helpActive } from '#lib/server/adminHelp.ts';
import { listAudit, logAudit } from '#lib/server/audit.ts';
import { deleteAccount, disableAccount, enableAccount, purgeAccount, restoreAccount, RESTORE_MS } from '#lib/server/accountLifecycle.ts';
import { accountSizeBytes } from '#lib/server/accountSize.ts';
import { bqUpload } from '#lib/server/bqUpload.ts';
import { getDb, withAccount } from '#lib/server/db.ts';
import { createLink } from '#lib/server/links.ts';
import { disableTotp } from '#lib/server/mfa.ts';
import { siteFor } from '#lib/server/siteConfig.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { SECTIONS, setVisibility } from '#lib/server/visibility.ts';
import type { Section } from '#lib/server/accountRoute.ts';
import { adminTarget, viewTarget } from './target.ts';

const inRange = (n: number, lo: number, hi: number) => Number.isInteger(n) && n >= lo && n <= hi;
const GONE = 'Restore the account first';

export const load: PageServerLoad = ({ locals, params }) => {
  const { actor, target: t, mode } = viewTarget(locals, params.username);
  const db = getSharedDb();
  return {
    mode,
    id: t.id, username: t.username, displayName: t.displayName, role: t.role,
    status: t.deletedAt ? ('deleted' as const) : t.status, eraseAt: t.deletedAt ? t.deletedAt + RESTORE_MS : null,
    helpActive: helpActive(t), helpUntil: t.helpUntil, canMakeRole: mode === 'full' && canChangeRole(actor),
    hasPassword: !!t.passwordHash, hasAuthenticator: !!t.totpSecret, hasDiscord: !!t.discordId,
    visibility: t.visibility, publicSections: t.publicSections.split(',').filter(Boolean),
    sizeBytes: accountSizeBytes(t.id), sizeLimitMb: t.sizeLimitMb, searchCap: t.searchCap,
    audit: listAudit(db, { accountId: t.id, limit: 50 })
  };
};

export const actions: Actions = {
  // The page's staged edits (role, visibility, limits) in one go. A field that is absent or unchanged writes nothing and logs nothing.
  save: async ({ locals, params, request }) => {
    const { actor, target } = adminTarget(locals, params.username, true);
    if (target.deletedAt) return fail(400, { error: GONE });
    const f = await request.formData();
    const db = getSharedDb();

    const role = f.get('role') === null ? null : String(f.get('role'));
    if (role !== null && role !== target.role) {
      if (actor.id === target.id || !canChangeRole(actor)) error(403, 'Only the owner can change roles');
      if (role !== 'admin' && role !== 'user') return fail(400, { error: 'Pick a role' });
    }
    const vis = f.get('visibility') === null ? null : String(f.get('visibility'));
    const sections = SECTIONS.filter((s) => f.getAll('section').map(String).includes(s));
    if (vis !== null && (!['public', 'private'].includes(vis) || f.getAll('section').some((s) => !SECTIONS.includes(String(s) as Section))))
      return fail(400, { error: 'Could not save visibility' });
    if (vis === 'public' && !sections.length) return fail(400, { error: 'Pick at least one section to make public, or choose Private' });
    const hasLimits = f.get('sizeLimitMb') !== null || f.get('searchCap') !== null;
    const sizeLimitMb = Number(f.get('sizeLimitMb') ?? target.sizeLimitMb);
    const searchCap = Number(f.get('searchCap') ?? target.searchCap);
    if (hasLimits && !inRange(sizeLimitMb, 50, 100_000)) return fail(400, { error: 'Size limit must be 50 to 100000 MB' });
    if (hasLimits && !inRange(searchCap, 0, 10_000)) return fail(400, { error: 'Monthly searches must be 0 to 10000' });

    if (role !== null && role !== target.role) {
      updateAccount(db, target.id, { role: role as 'admin' | 'user' });
      logAudit(db, { actor, account: target, action: 'role', detail: { old_role: target.role, new_role: role } });
    }
    if (vis !== null && (vis !== target.visibility || sections.join(',') !== target.publicSections)) {
      setVisibility(db, target.id, vis as 'public' | 'private', sections);
      logAudit(db, { actor, account: target, action: 'visibility', detail: { visibility: vis, sections } });
    }
    if (hasLimits && (sizeLimitMb !== target.sizeLimitMb || searchCap !== target.searchCap)) {
      updateAccount(db, target.id, { sizeLimitMb, searchCap });
      logAudit(db, { actor, account: target, action: 'limits', detail: { size_limit_mb: sizeLimitMb, search_cap: searchCap } });
    }
    return { done: 'Changes saved.' };
  },
  disable: async ({ locals, params }) => {
    const { actor, target } = adminTarget(locals, params.username);
    if (target.deletedAt) return fail(400, { error: GONE });
    disableAccount(getSharedDb(), actor, target);
    return { done: 'Account disabled.' };
  },
  enable: async ({ locals, params }) => {
    const { actor, target } = adminTarget(locals, params.username);
    if (target.deletedAt) return fail(400, { error: GONE });
    enableAccount(getSharedDb(), actor, target);
    return { done: 'Account enabled.' };
  },
  delete: async ({ locals, params }) => {
    const { actor, target } = adminTarget(locals, params.username);
    if (target.deletedAt) return fail(400, { error: 'That account is already deleted' });
    deleteAccount(getSharedDb(), actor, target);
    return { done: 'Account deleted. You can restore it for 90 days.' };
  },
  restore: async ({ locals, params }) => {
    const { actor, target } = adminTarget(locals, params.username);
    const r = restoreAccount(getSharedDb(), actor, target);
    if (r === 'too_late') return fail(400, { error: 'It is past 90 days, so this account cannot be restored' });
    if (r === 'not_deleted') return fail(400, { error: 'That account is not deleted' });
    return { done: 'Account restored.' };
  },
  purge: async ({ locals, params, request }) => {
    const { actor, target } = adminTarget(locals, params.username);
    if (!target.deletedAt) return fail(400, { error: 'Delete the account before erasing it' });
    if (String((await request.formData()).get('confirm') ?? '').trim().toLowerCase() !== target.username) return fail(400, { error: 'Type the username to erase everything' });
    purgeAccount(getSharedDb(), actor, target);
    redirect(303, '/admin');
  },
  resetLink: async ({ locals, params, url }) => {
    const { actor, target } = adminTarget(locals, params.username);
    if (target.deletedAt) return fail(400, { error: GONE });
    const db = getSharedDb();
    const token = createLink(db, { kind: 'reset', accountId: target.id, createdBy: actor.id });
    logAudit(db, { actor, account: target, action: 'reset_link' });
    return { resetUrl: `${siteFor(url.host).canonical ?? url.origin}/reset/${token}` };
  },
  mfaOff: async ({ locals, params }) => {
    const { actor, target } = adminTarget(locals, params.username, true);
    if (target.deletedAt) return fail(400, { error: GONE });
    disableTotp(getSharedDb(), target.id);
    logAudit(getSharedDb(), { actor, account: target, action: 'mfa_off' });
    return { done: 'Authenticator removed.' };
  },
  discordUnlink: async ({ locals, params }) => {
    const { actor, target } = adminTarget(locals, params.username, true);
    if (target.deletedAt) return fail(400, { error: GONE });
    updateAccount(getSharedDb(), target.id, { discordId: null });
    logAudit(getSharedDb(), { actor, account: target, action: 'discord_unlink' });
    return { done: 'Discord unlinked.' };
  },
  // bqUpload already refreshes the size cache and the 90% alert.
  import: async ({ locals, params, request }) => {
    const { actor, target } = adminTarget(locals, params.username, true);
    if (target.deletedAt) return fail(400, { error: GONE });
    const file = (await request.formData()).get('file');
    const r = await withAccount(target.id, () => bqUpload(getDb(), file));
    if (!r.ok) return fail(400, { error: r.error });
    logAudit(getSharedDb(), { actor, account: target, action: 'import' });
    return { done: 'Import finished.', changes: r.changes };
  }
};
