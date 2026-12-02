<script lang="ts">
  import { enhance } from '$app/forms';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { ADMIN_TABS, type AdminTab } from '#lib/adminTab.ts';
  import { formatInstant } from '#lib/localDate.ts';
  import { showToast } from '#lib/toast.svelte.ts';
  let { data, form } = $props();

  const TAB_LABEL: Record<AdminTab, string> = { accounts: 'Accounts', site: 'Site', log: 'Log' };
  const STATUS = { active: 'Active', disabled: 'Disabled', deleted: 'Deleted' } as const;
  const METHOD = { password: 'Password', authenticator: 'Authenticator', discord: 'Discord' } as const;
  const ACTION: Record<string, string> = {
    view_as_start: 'Started viewing as', view_as_stop: 'Stopped viewing as', role: 'Changed role', disable: 'Disabled', enable: 'Enabled',
    delete: 'Deleted', restore: 'Restored', purge: 'Purged', export: 'Exported data', import: 'Imported data', reset_link: 'Made a reset link',
    mfa_off: 'Turned off two-step sign-in', discord_unlink: 'Unlinked Discord', visibility: 'Changed visibility', limits: 'Changed limits',
    invite: 'Made an invite', invite_revoke: 'Revoked an invite', signup_mode: 'Changed sign-up mode', name_release: 'Released a username',
    trusted_host_add: 'Added a trusted site', trusted_host_remove: 'Removed a trusted site'
  };

  const when = (ms: number | null, seconds = false) =>
    ms === null ? 'Never' : formatInstant(new Date(ms).toISOString(), page.data.displayZone?.zone, page.data.dateFormat, seconds);
  const mb = (bytes: number) => (bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0);
  const detailText = (d: Record<string, unknown>) => Object.entries(d).map(([k, v]) => `${k.replaceAll('_', ' ')}: ${Array.isArray(v) ? v.join(', ') : v}`).join(' · ');
  const go = (t: AdminTab) => goto(`/admin?tab=${t}`, { replace: true, reset: false });
  const copy = async (text: string) => { await navigator.clipboard.writeText(text); showToast('Invite link copied.'); };

  const err = $derived(form && 'siteError' in form ? (form.siteError as string) : null);
  let mode = $state(data.tab === 'site' ? data.mode : 'invite');
  const live = $derived(data.accounts?.filter((a) => a.status !== 'deleted') ?? []);
  const deleted = $derived(data.accounts?.filter((a) => a.status === 'deleted') ?? []);
</script>

<svelte:head>
  <title>Bean Tracker - Admin</title>
</svelte:head>

<h1>Admin</h1>

<div class="tab-group" role="group" aria-label="Admin sections">
  {#each ADMIN_TABS as t (t)}
    <button type="button" aria-pressed={data.tab === t} onclick={() => go(t)}>{TAB_LABEL[t]}</button>
  {/each}
</div>

{#if data.tab === 'accounts'}
  {#snippet row(a: (typeof data.accounts & {})[number])}
    <tr>
      <td>{#if a.canManage}<a href="/admin/users/{a.username}">{a.username}</a>{:else}{a.username}{/if}</td>
      <td>{a.role === 'owner' ? 'Owner' : a.role === 'admin' ? 'Admin' : 'User'}</td>
      <td>{STATUS[a.status]}</td>
      <td>{a.signIn.map((m) => METHOD[m]).join(', ') || 'None'}</td>
      <td>{mb(a.sizeBytes)} MB of {a.sizeLimitMb} MB</td>
      <td>{a.status === 'deleted' ? `Erased ${when(a.eraseAt)}` : when(a.lastActiveAt)}</td>
    </tr>
  {/snippet}
  <h2 class="section-heading">Accounts</h2>
  <div class="table-scroll">
    <table class="data-table">
      <thead><tr><th>Username</th><th>Role</th><th>Status</th><th>Sign-in</th><th>Size</th><th>Last active</th></tr></thead>
      <tbody>{#each live as a (a.id)}{@render row(a)}{/each}</tbody>
    </table>
  </div>
  {#if deleted.length}
    <h2 class="section-heading">Deleted</h2>
    <p class="muted">Restore a deleted account from its page until it is erased.</p>
    <div class="table-scroll">
      <table class="data-table">
        <thead><tr><th>Username</th><th>Role</th><th>Status</th><th>Sign-in</th><th>Size</th><th>Erased</th></tr></thead>
        <tbody>{#each deleted as a (a.id)}{@render row(a)}{/each}</tbody>
      </table>
    </div>
  {/if}
{:else if data.tab === 'site'}
  {#if err}<p class="badge badge-urgent" role="alert">{err}</p>{/if}

  <h2 class="section-heading">Invites</h2>
  <form method="POST" action="?/invite" use:enhance class="inline-form">
    <div class="form-field">
      <label for="invite-role">Role</label>
      <select id="invite-role" name="role" class="ctl-select">
        <option value="user">User</option>
        {#if data.canMakeAdmin}<option value="admin">Admin</option>{/if}
      </select>
    </div>
    <button class="button" type="submit">Make an invite link</button>
  </form>
  {#if form && 'inviteUrl' in form}
    <p class="notice notice-fresh" role="status">Invite link (shown once): <code class="invite-url">{form.inviteUrl}</code>
      <button type="button" class="button button-secondary" onclick={() => copy(String(form.inviteUrl))}>Copy</button></p>
  {/if}
  <h3>Pending invites</h3>
  {#if data.invites.length}
    <div class="table-scroll">
      <table class="data-table">
        <thead><tr><th>Role</th><th>Made by</th><th>Made</th><th>Expires</th><th></th></tr></thead>
        <tbody>
          {#each data.invites as i (i.id)}
            <tr>
              <td>{i.role === 'admin' ? 'Admin' : 'User'}</td><td>{i.createdBy}</td><td>{when(i.createdAt)}</td><td>{when(i.expiresAt)}</td>
              <td><form method="POST" action="?/revokeInvite" use:enhance><input type="hidden" name="id" value={i.id} /><button class="button button-secondary" type="submit">Revoke</button></form></td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {:else}<p class="muted">No pending invites.</p>{/if}

  <h2 class="section-heading">Sign-up</h2>
  <form method="POST" action="?/signupMode" use:enhance class="inline-form">
    <div class="form-field">
      <label for="mode">Sign-up mode</label>
      <select id="mode" name="mode" class="ctl-select" bind:value={mode}>
        <option value="invite">Invite only</option>
        <option value="open">Open</option>
        <option value="discord_server">Discord server</option>
      </select>
    </div>
    {#if mode === 'discord_server'}
      <div class="form-field">
        <label for="guild">Discord server id</label>
        <input id="guild" name="guild" value={data.guildId} autocomplete="off" required />
      </div>
    {/if}
    <button class="button" type="submit">Save</button>
  </form>
  {#if form && 'modeSaved' in form}<p class="muted" role="status">Sign-up mode saved.</p>{/if}

  <h2 class="section-heading">Held usernames</h2>
  {#if data.held.length}
    <div class="table-scroll">
      <table class="data-table">
        <thead><tr><th>Name</th><th>Held for</th><th>Since</th><th>Until</th><th></th></tr></thead>
        <tbody>
          {#each data.held as h (h.name)}
            <tr>
              <td>{h.name}</td><td>{h.deleted ? 'Deleted account' : 'Renamed account'}</td><td>{when(h.since)}</td><td>{h.until === null ? 'Until released' : when(h.until)}</td>
              <td>
                {#if h.releasable}
                  <form method="POST" action="?/releaseName" use:enhance><input type="hidden" name="name" value={h.name} /><button class="button button-secondary" type="submit">Release</button></form>
                {:else}<span class="muted">Purge first</span>{/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {:else}<p class="muted">No held usernames.</p>{/if}

  <h2 class="section-heading">Trusted sites</h2>
  <p class="muted">Links to these sites open straight away on other people's pages. Any other site shows a "You're leaving" page first.</p>
  <form method="POST" action="?/addHost" use:enhance class="inline-form">
    <div class="form-field">
      <label for="host">Add a site</label>
      <input id="host" name="host" placeholder="example.com" autocomplete="off" required />
    </div>
    <button class="button" type="submit">Add</button>
  </form>
  {#if data.hosts.length}
    <div class="table-scroll">
      <table class="data-table">
        <thead><tr><th>Site</th><th>Added</th><th></th></tr></thead>
        <tbody>
          {#each data.hosts as h (h.host)}
            <tr>
              <td>{h.host}</td><td>{when(Date.parse(h.addedAt))}</td>
              <td><form method="POST" action="?/removeHost" use:enhance><input type="hidden" name="host" value={h.host} /><button class="button button-secondary" type="submit">Remove</button></form></td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
{:else}
  <h2 class="section-heading">Log</h2>
  {#if data.audit.length}
    <div class="table-scroll">
      <table class="data-table">
        <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Account</th><th>Detail</th></tr></thead>
        <tbody>
          {#each data.audit as e (e.id)}
            <tr>
              <td>{when(e.at, true)}</td>
              <td>{e.actorName ?? (e.actorId === null ? 'The system' : `Deleted account #${e.actorId}`)}</td>
              <td>{ACTION[e.action] ?? e.action}</td>
              <td>{e.accountName ?? (e.accountId === null ? '' : `Deleted account #${e.accountId}`)}</td>
              <td>{detailText(e.detail)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    {#if data.olderBefore !== null}<p><a class="button button-secondary" href="?tab=log&before={data.olderBefore}">Older</a></p>{/if}
  {:else}<p class="muted">Nothing logged yet.</p>{/if}
{/if}

<style>
  .muted { color: var(--color-text-muted); }
  .inline-form { display: flex; flex-wrap: wrap; align-items: end; gap: var(--space-2) var(--space-4); }
  .inline-form :global(.form-field) { margin-bottom: 0; }
  .invite-url { overflow-wrap: anywhere; }
  .notice { max-width: none; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); margin-top: var(--space-3); }
  h3 { margin-top: var(--space-5); }
</style>
