import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { updateAccount } from '#lib/server/accounts.ts';
import { canChangeRole } from '#lib/server/adminRules.ts';
import { helpActive } from '#lib/server/adminHelp.ts';
import { listAudit, logAudit } from '#lib/server/audit.ts';
import { deleteAccount, disableAccount, enableAccount, purgeAccount, restoreAccount, RESTORE_MS } from '#lib/server/accountLifecycle.ts';
import { accountSizeBytes, forgetSize } from '#lib/server/accountSize.ts';
import { startViewAs } from '#lib/server/viewAs.ts';
import { rotateSessionToken } from '#lib/server/sessions.ts';
import { bqUpload, getReviewFirst } from '#lib/server/bqUpload.ts';
import { listImports, undoImport, UndoError } from '#lib/server/importBatches.ts';
import { undoLines } from '#lib/importSummary.ts';
import { dropKept, keptPath } from '#lib/server/keptExport.ts';
import { exportSummary } from '#lib/server/bqExport.ts';
import { accountDir, getDb, withAccount } from '#lib/server/db.ts';
import { createLink } from '#lib/server/links.ts';
import { disableTotp } from '#lib/server/mfa.ts';
import { siteFor } from '#lib/server/siteConfig.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { SECTIONS, setVisibility } from '#lib/server/visibility.ts';
import type { Section } from '#lib/server/accountRoute.ts';
import { adminTarget, viewTarget } from './target.ts';

const inRange = (n: number, lo: number, hi: number) => Number.isInteger(n) && n >= lo && n <= hi;
const GONE = 'Restore the account first';

// Opening an account creates its database, so looking for imports must not open one that was never made.
const hasDb = (id: number) => existsSync(join(accountDir(id), 'account.db'));

// The Data section's import list and select. A database that won't open leaves them empty, not the page down.
function bqData(id: number) {
  const none = { imports: [] as ReturnType<typeof listImports>, reviewFirst: true };
  if (!hasDb(id)) return none;
  try {
    return withAccount(id, () => ({ imports: listImports(getDb()), reviewFirst: getReviewFirst(getDb()) }));
  } catch (err) {
    console.error('admin: could not read imports of account', id, err);
    return none;
  }
}

// The Data card's BQ export row. Null: nothing kept. Else streamed (it unzips and compares the whole export), so the
// page never waits for it; a failure resolves to null and the row says so.
function bqSummary(id: number) {
  if (!existsSync(keptPath(id))) return null;
  const read = async () => withAccount(id, () => exportSummary(getDb(), id));
  return read().catch((err) => {
    console.error('admin: could not read the kept bq export of account', id, err);
    return null;
  });
}

export const load: PageServerLoad = ({ locals, params }) => {
  const { actor, target: t, mode } = viewTarget(locals, params.username);
  const db = getSharedDb();
  const bq = mode === 'view' || t.deletedAt ? { imports: [], reviewFirst: true } : bqData(t.id);
  return {
    mode, ...bq,
    bqExport: mode === 'view' ? null : bqSummary(t.id),
    id: t.id, username: t.username, displayName: t.displayName, role: t.role,
    status: t.deletedAt ? ('deleted' as const) : t.status, eraseAt: t.deletedAt ? t.deletedAt + RESTORE_MS : null,
    helpActive: helpActive(t),
    viewAsAlerts: actor.role === 'owner' && !helpActive(t), // the owner may view with help off; the person gets an alert
    // why "View as" is off (null = allowed); only meaningful in mode full
    viewAsBlocked: mode !== 'full' ? 'You can only view as someone you manage.'
      : t.deletedAt || t.status !== 'active' ? 'This account is disabled or deleted.'
      : !helpActive(t) && actor.role !== 'owner' ? 'Help is off for this account.' : null,
    helpUntil: t.helpUntil, canMakeRole: mode === 'full' && canChangeRole(actor),
    hasPassword: !!t.passwordHash, hasAuthenticator: !!t.totpSecret, hasDiscord: !!t.discordId,
    visibility: t.visibility, publicSections: t.publicSections.split(',').filter(Boolean),
    sizeBytes: accountSizeBytes(t.id), sizeLimitMb: t.sizeLimitMb, searchCap: t.searchCap,
    audit: listAudit(db, { accountId: t.id, limit: 50 })
  };
};

const LIFECYCLE = ['disable', 'enable', 'delete', 'restore', 'purge'] as const;
type Lifecycle = (typeof LIFECYCLE)[number];

export const actions: Actions = {
  // Everything staged on the page in one go: validate all first, then apply (import undos, then the import, erase last), so a
  // refused item fails the whole save. Absent or unchanged fields write and log nothing. Same gates as the one-off actions had:
  // role and lifecycle need rank over the target; the owner-self allow-list covers data, sign-in and limits only.
  save: async ({ locals, params, request }) => {
    const { actor, target, mode } = adminTarget(locals, params.username, true);
    const f = await request.formData();
    const db = getSharedDb();
    const deleted = !!target.deletedAt;

    const act = f.get('lifecycle') === null || f.get('lifecycle') === '' ? null : (String(f.get('lifecycle')) as Lifecycle);
    if (act !== null && !LIFECYCLE.includes(act)) return fail(400, { error: 'Could not save that change' });
    if (act !== null && mode !== 'full') error(404);
    const mfaOff = f.get('mfaOff') !== null;
    if (mfaOff && mode !== 'full') error(404); // your own two-step sign-in is changed on Sign in and security, not here
    const unlink = f.get('discordUnlink') !== null;
    const file = f.get('file');
    const upload = file instanceof File && file.size > 0 ? file : null;
    const importMode = String(f.get('importMode') ?? 'own');
    if (!['own', 'review', 'auto'].includes(importMode)) return fail(400, { error: 'Could not save that change' });
    const undoIds = [...new Set(f.getAll('undoImport').map(String))];
    const role = f.get('role') === null ? null : String(f.get('role'));
    const vis = f.get('visibility') === null ? null : String(f.get('visibility'));
    const hasLimits = f.get('sizeLimitMb') !== null || f.get('searchCap') !== null;
    // A deleted account takes only Restore or Erase.
    if (deleted && (mfaOff || unlink || upload || undoIds.length || role !== null || vis !== null || hasLimits || (act !== null && act !== 'restore' && act !== 'purge'))) return fail(400, { error: GONE });
    if (!deleted && (act === 'restore' || act === 'purge')) return fail(400, { error: act === 'purge' ? 'Delete the account before erasing it' : 'That account is not deleted' });
    if (!deleted && act === 'enable' && target.status !== 'disabled') return fail(400, { error: 'That account is already enabled' });
    if (!deleted && act === 'disable' && target.status === 'disabled') return fail(400, { error: 'That account is already disabled' });
    if (act === 'restore' && Date.now() - target.deletedAt! >= RESTORE_MS) return fail(400, { error: 'It is past 90 days, so this account cannot be restored' });
    if (act === 'purge' && String(f.get('confirm') ?? '').trim().toLowerCase() !== target.username) return fail(400, { error: 'Type the username to erase everything' });

    if (role !== null && role !== target.role) {
      if (actor.id === target.id || !canChangeRole(actor)) error(403, 'Only the owner can change roles');
      if (role !== 'admin' && role !== 'user') return fail(400, { error: 'Pick a role' });
    }
    const sections = SECTIONS.filter((s) => f.getAll('section').map(String).includes(s));
    if (vis !== null && (!['public', 'private'].includes(vis) || f.getAll('section').some((s) => !SECTIONS.includes(String(s) as Section))))
      return fail(400, { error: 'Could not save visibility' });
    if (vis === 'public' && !sections.length) return fail(400, { error: 'Pick at least one section to make public, or choose Private' });
    // Absent = unchanged. Sent blank is a mistake (Number('') is 0), so it fails the range check below.
    const num = (k: string, keep: number) => (f.get(k) === null ? keep : String(f.get(k)).trim() === '' ? NaN : Number(f.get(k)));
    const sizeLimitMb = num('sizeLimitMb', target.sizeLimitMb);
    const searchCap = num('searchCap', target.searchCap);
    if (hasLimits && !inRange(sizeLimitMb, 50, 100_000)) return fail(400, { error: 'Size limit must be 50 to 100000 MB' });
    if (hasLimits && !inRange(searchCap, 0, 10_000)) return fail(400, { error: 'Monthly searches must be 0 to 10000' });

    // Every id must be on the list before anything is written. The list is newest first, which is the order to undo in.
    const undos = undoIds.length && hasDb(target.id) ? withAccount(target.id, () => listImports(getDb())).map((i) => i.id).filter((id) => undoIds.includes(String(id))) : [];
    if (undos.length !== undoIds.length) return fail(400, { error: 'That import can no longer be undone. Reload the page.' });

    // Undos and the import can still be refused (already undone, over the size limit, a bad zip), so they run before the rest.
    // ponytail: each commits on its own, so a later failure leaves the earlier ones applied; wrap them in one transaction if that ever bites.
    const undone = { beans: 0, brews: 0, coffees: 0, keptBags: 0, keptGear: 0, removedGear: 0 };
    let ran = 0;
    let stillKept = false;
    const undoneSoFar = () => (ran ? { undone: [...undoLines(undone), ...(stillKept ? ["The copy kept for Export to BQ couldn't be removed and is still there."] : [])] } : {});
    for (const id of undos) {
      let r: typeof undone;
      try {
        r = withAccount(target.id, () => undoImport(getDb(), id));
      } catch (err) {
        if (err instanceof UndoError) return fail(400, { error: err.message, ...undoneSoFar() });
        throw err;
      }
      // The zip this import supplied, if any. The undo has committed, so a failure here is only reported.
      try {
        withAccount(target.id, () => dropKept(getDb(), target.id, id));
      } catch (err) {
        console.error('dropping the kept bq export failed', err);
        stillKept = true;
      }
      forgetSize(target.id);
      logAudit(db, {
        actor, account: target, action: 'import_undo',
        detail: { beans: r.beans, brews: r.brews, coffees: r.coffees, kept_coffees_or_bags: r.keptBags, kept_gear_or_waters: r.keptGear, removed_gear_or_waters: r.removedGear }
      });
      for (const k of Object.keys(undone) as (keyof typeof undone)[]) undone[k] += r[k];
      ran++;
    }
    let imported: object = {};
    if (upload) {
      const review = importMode === 'own' ? undefined : importMode === 'review';
      const r = await withAccount(target.id, () => bqUpload(getDb(), upload, { actor: actor.username, review }));
      if (!r.ok) return fail(400, { error: ran ? `${r.error.replace(/\.$/, '')}. The undo was done; nothing else was saved.` : r.error, ...undoneSoFar() });
      imported = { changes: r.changes, auto: r.auto, kept: r.kept };
      logAudit(db, { actor, account: target, action: 'import', detail: { mode: r.auto ? 'automatic' : 'review' } });
    }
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
    if (mfaOff) {
      disableTotp(db, target.id);
      logAudit(db, { actor, account: target, action: 'mfa_off' });
    }
    if (unlink) {
      updateAccount(db, target.id, { discordId: null });
      logAudit(db, { actor, account: target, action: 'discord_unlink' });
    }
    if (act === 'disable') disableAccount(db, actor, target);
    if (act === 'enable') enableAccount(db, actor, target);
    if (act === 'delete') deleteAccount(db, actor, target);
    if (act === 'restore') restoreAccount(db, actor, target);
    if (act === 'purge') {
      purgeAccount(db, actor, target);
      redirect(303, '/admin');
    }
    return { done: 'Changes saved.', ...imported, ...undoneSoFar() };
  },
  // Navigation, not a staged setting: starts the view and goes to the person's page.
  viewAs: async ({ locals, params, cookies }) => {
    const { actor, target } = adminTarget(locals, params.username);
    if (locals.sessionId === null) error(404);
    const r = startViewAs(getSharedDb(), actor, target, locals.sessionId);
    if (r !== 'ok') return fail(400, { error: r === 'help_off' ? 'Help is off for this account' : 'This account cannot be viewed' });
    rotateSessionToken({ cookies }, locals.sessionId);
    redirect(303, `/users/${target.username}`);
  },
  resetLink: async ({ locals, params, url }) => {
    const { actor, target } = adminTarget(locals, params.username);
    if (target.deletedAt) return fail(400, { error: GONE });
    const db = getSharedDb();
    const token = createLink(db, { kind: 'reset', accountId: target.id, createdBy: actor.id });
    logAudit(db, { actor, account: target, action: 'reset_link' });
    return { resetUrl: `${siteFor(url.host).canonical ?? url.origin}/reset/${token}` };
  }
};
