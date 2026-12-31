import { error, fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getAccount, findByUsername, type Role } from '#lib/server/accounts.ts';
import { canManage } from '#lib/server/adminRules.ts';
import { requireAdmin } from '#lib/server/auth.ts';
import { listAccounts, listHeldNames, listPendingInvites } from '#lib/server/adminList.ts';
import { listAudit, logAudit } from '#lib/server/audit.ts';
import { releaseName } from '#lib/server/accountLifecycle.ts';
import { createLink, revokeLink } from '#lib/server/links.ts';
import { siteFor } from '#lib/server/siteConfig.ts';
import { getSetting, getSharedDb, setSetting, signupMode } from '#lib/server/sharedDb.ts';
import { addTrustedHost, bareHost, listTrustedHosts, removeTrustedHost } from '#lib/server/trustedHosts.ts';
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
  // Immediate, like making an invite. Only invites for a role strictly below the actor's: an admin revokes user invites, the owner admin and user ones.
  revoke: async ({ locals, request }) => {
    const actor = requireAdmin(locals);
    const db = getSharedDb();
    const id = Number(await field(request, 'id'));
    const link = db.prepare(`SELECT role FROM links WHERE rowid = ? AND kind = 'invite' AND used_at IS NULL AND expires_at > ?`).get(id, Date.now()) as { role: Role } | undefined;
    if (!link) return fail(400, { siteError: 'That invite is already used or expired' });
    if (!canManage({ id: -1, role: actor.role }, { id: -2, role: link.role })) error(403, 'You cannot revoke that invite');
    revokeLink(db, id);
    logAudit(db, { actor, action: 'invite_revoke' });
    return {};
  },
  // Everything staged on the Site tab, in one go: validate all first, then apply. A refused item fails the whole save.
  save: async ({ locals, request }) => {
    const actor = requireAdmin(locals);
    const db = getSharedDb();
    const f = await request.clone().formData();
    const list = (name: string) => [...new Set(f.getAll(name).map((v) => String(v).trim()).filter(Boolean))];
    const mode = f.get('mode') === null ? null : String(f.get('mode'));
    const guild = String(f.get('guild') ?? '').trim();
    const rawAdds = list('addHost');
    const adds = [...new Set(rawAdds.map((h) => bareHost(h)))];
    const removes = [...new Set(list('removeHost').map((h) => bareHost(h) ?? h))];
    const releases = [...new Set(list('release').map((n) => n.toLowerCase()))];

    if (mode !== null && mode !== 'invite' && mode !== 'open' && mode !== 'discord_server') return fail(400, { siteError: 'Pick a sign-up mode' });
    if (mode === 'discord_server' && !guild) return fail(400, { siteError: 'Discord server mode needs a server id' });
    for (const [i, h] of adds.entries()) if (!h) return fail(400, { siteError: `Not a web address: ${rawAdds[i]}` });
    for (const name of releases) {
      // The holder: the account that renamed away from the name, or a purged account's tombstone. Same limits as managing it.
      const held = db.prepare(`SELECT account_id FROM held_usernames WHERE name = ?`).get(name) as { account_id: number } | undefined;
      const holder = held ? getAccount(db, held.account_id) : findByUsername(db, name);
      if (holder && holder.id !== actor.id && !canManage(actor, holder)) error(403, 'You cannot release that name');
      if (!held && !(holder && holder.purgedAt)) return fail(400, { siteError: 'That name is not released early: erase the deleted account first' });
    }

    if (mode !== null && (mode !== signupMode(db) || (guild && guild !== getSetting(db, 'discord_guild_id')))) {
      if (guild) setSetting(db, 'discord_guild_id', guild);
      setSetting(db, 'signup_mode', mode);
      logAudit(db, { actor, action: 'signup_mode', detail: { mode } });
    }
    const listed = (h: string) => listTrustedHosts(db).some((x) => x.host === h);
    // Logged only when the list really changed: adding a listed host or removing an unlisted one is a no-op.
    for (const h of adds as string[]) {
      const had = listed(h);
      addTrustedHost(db, h);
      if (!had) logAudit(db, { actor, action: 'trusted_host_add', detail: { host: h } });
    }
    for (const h of removes) {
      const had = listed(h);
      removeTrustedHost(db, h);
      if (had) logAudit(db, { actor, action: 'trusted_host_remove', detail: { host: h } });
    }
    for (const name of releases) releaseName(db, actor, name);
    return { done: 'Changes saved.' };
  }
};
