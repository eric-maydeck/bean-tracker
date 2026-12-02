import { error, fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getAccount, findByUsername, type Role } from '#lib/server/accounts.ts';
import { canManage, requireAdmin } from '#lib/server/adminRules.ts';
import { listAccounts, listHeldNames, listPendingInvites } from '#lib/server/adminList.ts';
import { listAudit, logAudit } from '#lib/server/audit.ts';
import { releaseName } from '#lib/server/accountLifecycle.ts';
import { createLink, revokeLink } from '#lib/server/links.ts';
import { siteFor } from '#lib/server/siteConfig.ts';
import { getSetting, getSharedDb, setSetting, signupMode } from '#lib/server/sharedDb.ts';
import { addTrustedHost, InvalidTrustedHostError, listTrustedHosts, removeTrustedHost } from '#lib/server/trustedHosts.ts';
import { parseAdminBefore, parseAdminTab } from '#lib/adminTab.ts';

const PAGE = 50;
const field = async (request: Request, name: string) => String((await request.clone().formData()).get(name) ?? '').trim();

export const load: PageServerLoad = ({ locals, url }) => {
  const actor = requireAdmin(locals);
  const db = getSharedDb();
  const tab = parseAdminTab(url.searchParams);
  if (tab === 'accounts')
    return { tab, accounts: listAccounts(db).map((a) => ({ ...a, canManage: canManage(actor, a) })) };
  if (tab === 'site') {
    const now = Date.now();
    return {
      tab, mode: signupMode(db), guildId: getSetting(db, 'discord_guild_id') ?? '', canMakeAdmin: actor.role === 'owner',
      invites: listPendingInvites(db, now), held: listHeldNames(db, now), hosts: listTrustedHosts(db)
    };
  }
  const rows = listAudit(db, { before: parseAdminBefore(url.searchParams), limit: PAGE + 1 });
  const audit = rows.slice(0, PAGE);
  return { tab, audit, olderBefore: rows.length > PAGE ? audit[PAGE - 1].id : null };
};

export const actions: Actions = {
  // Only the owner makes admin invites; the link shows once in the result.
  invite: async ({ locals, request, url }) => {
    const actor = requireAdmin(locals);
    const role = await field(request, 'role');
    if (role !== 'user' && role !== 'admin') return fail(400, { siteError: 'Pick a role' });
    if (role === 'admin' && actor.role !== 'owner') error(403, 'Only the owner can invite an admin');
    const db = getSharedDb();
    const token = createLink(db, { kind: 'invite', role: role as Role, createdBy: actor.id });
    logAudit(db, { actor, action: 'invite', detail: { role } });
    return { inviteUrl: `${siteFor(url.host).canonical ?? url.origin}/invite/${token}` };
  },
  revokeInvite: async ({ locals, request }) => {
    const actor = requireAdmin(locals);
    const db = getSharedDb();
    const id = Number(await field(request, 'id'));
    const link = db.prepare(`SELECT role FROM links WHERE rowid = ? AND kind = 'invite'`).get(id) as { role: Role } | undefined;
    // Only invites for a role strictly below the actor's: an admin revokes user invites, the owner admin and user ones.
    if (link && !canManage({ id: -1, role: actor.role }, { id: -2, role: link.role })) error(403, 'You cannot revoke that invite');
    if (!revokeLink(db, id)) return fail(400, { siteError: 'That invite is already used or expired' });
    logAudit(db, { actor, action: 'invite_revoke' });
    return { revoked: true };
  },
  signupMode: async ({ locals, request }) => {
    const actor = requireAdmin(locals);
    const mode = await field(request, 'mode');
    const guild = await field(request, 'guild');
    if (mode !== 'invite' && mode !== 'open' && mode !== 'discord_server') return fail(400, { siteError: 'Pick a sign-up mode' });
    if (mode === 'discord_server' && !guild) return fail(400, { siteError: 'Discord server mode needs a server id' });
    const db = getSharedDb();
    if (guild) setSetting(db, 'discord_guild_id', guild);
    setSetting(db, 'signup_mode', mode);
    logAudit(db, { actor, action: 'signup_mode', detail: { mode } });
    return { modeSaved: true };
  },
  releaseName: async ({ locals, request }) => {
    const actor = requireAdmin(locals);
    const name = (await field(request, 'name')).toLowerCase();
    const db = getSharedDb();
    // The holder: the account that renamed away from the name, or a purged account's tombstone. Same limits as managing it.
    const held = db.prepare(`SELECT account_id FROM held_usernames WHERE name = ?`).get(name) as { account_id: number } | undefined;
    const holder = held ? getAccount(db, held.account_id) : findByUsername(db, name);
    if (holder && holder.id !== actor.id && !canManage(actor, holder)) error(403, 'You cannot release that name');
    if (!releaseName(db, actor, name)) return fail(400, { siteError: 'That name is not released early: purge the deleted account first' });
    return { released: true };
  },
  addHost: async ({ locals, request }) => {
    const actor = requireAdmin(locals);
    const db = getSharedDb();
    try {
      const host = addTrustedHost(db, await field(request, 'host'));
      logAudit(db, { actor, action: 'trusted_host_add', detail: { host } });
    } catch (e) {
      if (e instanceof InvalidTrustedHostError) return fail(400, { siteError: e.message });
      throw e;
    }
    return { hostSaved: true };
  },
  removeHost: async ({ locals, request }) => {
    const actor = requireAdmin(locals);
    const host = await field(request, 'host');
    removeTrustedHost(getSharedDb(), host);
    logAudit(getSharedDb(), { actor, action: 'trusted_host_remove', detail: { host } });
    return { hostRemoved: true };
  }
};
