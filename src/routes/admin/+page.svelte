<script lang="ts">
  import { enhance } from '$app/forms';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { ADMIN_TABS, type AdminTab } from '#lib/adminTab.ts';
  import { AUDIT_ACTION as ACTION, auditDetailText as detailText } from '#lib/adminLabels.ts';
  import { formatInstant } from '#lib/localDate.ts';
  import { showToast } from '#lib/toast.svelte.ts';
  import { bareHost } from '#lib/bareHost.ts';
  import SaveBar from './SaveBar.svelte';
  import './admin.css';
  let { data, form } = $props();

  const TAB_LABEL: Record<AdminTab, string> = { accounts: 'Accounts', site: 'Site', log: 'Log' };
  const STATUS = { active: 'Active', disabled: 'Disabled', deleted: 'Deleted' } as const;
  const METHOD = { password: 'Password', authenticator: 'Authenticator', discord: 'Discord' } as const;

  const when = (ms: number | null, seconds = false) =>
    ms === null ? 'Never' : formatInstant(new Date(ms).toISOString(), page.data.displayZone?.zone, page.data.dateFormat, seconds);
  const mb = (bytes: number) => (bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0);
  const go = (t: AdminTab) => goto(`/admin?tab=${t}`, { replace: true, reset: false });
  const copy = async (text: string) => { await navigator.clipboard.writeText(text); showToast('Invite link copied.'); };

  const err = $derived(form && 'siteError' in form ? (form.siteError as string) : null);
  // Everything on the Site tab that changes a setting is staged: nothing is written until "Save all".
  let mode = $state(data.tab === 'site' ? data.mode : 'invite');
  let guild = $state(data.tab === 'site' ? data.guildId : '');
  let adds = $state<string[]>([]);
  let removes = $state<string[]>([]);
  let releases = $state<string[]>([]);
  let revokes = $state<string[]>([]);
  let newHost = $state('');
  const flip = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const stageHost = () => {
    const h = bareHost(newHost) ?? newHost.trim();
    if (h && !adds.includes(h) && !(data.tab === 'site' && data.hosts.some((x) => x.host === h))) adds = [...adds, h];
    newHost = '';
  };
  const siteCount = $derived(
    data.tab !== 'site' ? 0 : (mode !== data.mode ? 1 : 0) + (mode === 'discord_server' && guild !== data.guildId ? 1 : 0) + adds.length + removes.length + releases.length + revokes.length
  );
  const siteValid = $derived(mode !== 'discord_server' || guild.trim() !== '');
  const revertSite = () => {
    if (data.tab === 'site') { mode = data.mode; guild = data.guildId; }
    adds = []; removes = []; releases = []; revokes = [];
  };
  const runSite: import('$app/forms').SubmitFunction = () => async ({ result, update }) => {
    await update({ reset: false });
    if (result.type === 'success') {
      adds = []; removes = []; releases = []; revokes = [];
      showToast('Changes saved.');
    }
  };
  const live = $derived(data.accounts?.filter((a) => a.status !== 'deleted') ?? []);
  const deleted = $derived(data.accounts?.filter((a) => a.status === 'deleted') ?? []);
</script>

<svelte:head>
  <title>Bean Tracker - Admin</title>
</svelte:head>

<h1>Admin</h1>

<div class="admin">

<div class="tab-group" role="group" aria-label="Admin sections">
  {#each ADMIN_TABS as t (t)}
    <button type="button" aria-pressed={data.tab === t} onclick={() => go(t)}>{TAB_LABEL[t]}</button>
  {/each}
</div>

{#if data.tab === 'accounts'}
  {#snippet row(a: (typeof data.accounts & {})[number])}
    {@const roleText = a.role === 'owner' ? 'Owner' : a.role === 'admin' ? 'Admin' : 'User'}
    {@const signInText = a.signIn.map((m) => METHOD[m]).join(', ') || 'None'}
    <tr>
      <td><a href="/admin/users/{a.username}">{a.username}</a><span class="sub">{roleText} · {signInText}</span></td>
      <td class="wide">{roleText}</td>
      <td>{STATUS[a.status]}</td>
      <td class="wide">{signInText}</td>
      <td>{mb(a.sizeBytes)} MB of {a.sizeLimitMb} MB</td>
      <td>{a.status === 'deleted' ? when(a.eraseAt) : when(a.lastActiveAt)}</td>
    </tr>
  {/snippet}
  <h2 class="section-heading">Accounts</h2>
  <div class="table-scroll">
    <table class="data-table fit">
      <thead><tr><th>Username</th><th class="wide">Role</th><th>Status</th><th class="wide">Sign-in</th><th>Size</th><th>Last active</th></tr></thead>
      <tbody>{#each live as a (a.id)}{@render row(a)}{/each}</tbody>
    </table>
  </div>
  {#if deleted.length}
    <h2 class="section-heading">Deleted</h2>
    <p class="muted">Restore a deleted account from its page until it is erased.</p>
    <div class="table-scroll">
      <table class="data-table fit">
        <thead><tr><th>Username</th><th class="wide">Role</th><th>Status</th><th class="wide">Sign-in</th><th>Size</th><th>Erases on</th></tr></thead>
        <tbody>{#each deleted as a (a.id)}{@render row(a)}{/each}</tbody>
      </table>
    </div>
  {/if}
{:else if data.tab === 'site'}
  {#if err}<p class="badge badge-urgent" role="alert">{err}</p>{/if}

  <h2 class="section-heading">Invites</h2>
  <form method="POST" action="?tab=site&/invite" use:enhance class="inline-form">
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
      <table class="data-table fit">
        <thead><tr><th>Role</th><th class="wide">Made by</th><th class="wide">Made</th><th>Expires</th><th></th></tr></thead>
        <tbody>
          {#each data.invites as i (i.id)}
            <tr>
              <td>{i.role === 'admin' ? 'Admin' : 'User'}{#if revokes.includes(String(i.id))}<span class="pending">Will be revoked when you save</span>{/if}<span class="sub">Made by {i.createdBy} · {when(i.createdAt)}</span></td><td class="wide">{i.createdBy}</td><td class="wide">{when(i.createdAt)}</td><td>{when(i.expiresAt)}</td>
              <td><button class="button button-secondary" type="button" onclick={() => (revokes = flip(revokes, String(i.id)))}>{revokes.includes(String(i.id)) ? 'Undo' : 'Revoke'}</button></td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {:else}<p class="muted">No pending invites.</p>{/if}

  <h2 class="section-heading">Sign-up</h2>
  <form id="site-form" method="POST" action="?tab=site&/save" use:enhance={runSite} class="inline-form">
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
        <input id="guild" name="guild" bind:value={guild} autocomplete="off" required />
      </div>
    {/if}
    {#each adds as h (h)}<input type="hidden" name="addHost" value={h} />{/each}
    {#each removes as h (h)}<input type="hidden" name="removeHost" value={h} />{/each}
    {#each releases as n (n)}<input type="hidden" name="release" value={n} />{/each}
    {#each revokes as id (id)}<input type="hidden" name="revoke" value={id} />{/each}
  </form>
  {#if mode === 'discord_server'}
    <p class="text-muted help">In Discord, turn on Developer Mode (User settings, Advanced), then right-click the server and choose Copy Server ID. People who sign in with Discord and are in that server can create an account.</p>
  {/if}

  <h2 class="section-heading">Held usernames</h2>
  {#if data.held.length}
    <div class="table-scroll">
      <table class="data-table fit">
        <thead><tr><th>Name</th><th class="wide">Held for</th><th class="wide">Since</th><th>Until</th><th></th></tr></thead>
        <tbody>
          {#each data.held as h (h.name)}
            <tr>
              <td>{h.name}{#if releases.includes(h.name)}<span class="pending">Will be released when you save</span>{/if}<span class="sub">{h.deleted ? 'Deleted account' : 'Renamed account'} · since {when(h.since)}</span></td><td class="wide">{h.deleted ? 'Deleted account' : 'Renamed account'}</td><td class="wide">{when(h.since)}</td><td>{h.until === null ? 'Until released' : when(h.until)}</td>
              <td>
                {#if h.releasable}
                  <button class="button button-secondary" type="button" onclick={() => (releases = flip(releases, h.name))}>{releases.includes(h.name) ? 'Undo' : 'Release'}</button>
                {:else}<span class="muted">Erase first</span>{/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {:else}<p class="muted">No held usernames.</p>{/if}

  <h2 class="section-heading">Trusted sites</h2>
  <p class="muted">Links to these sites open straight away on other people's pages. Any other site shows a "You're leaving" page first.</p>
  <div class="inline-form">
    <div class="form-field">
      <label for="host">Add a site</label>
      <input id="host" placeholder="example.com" autocomplete="off" bind:value={newHost} onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), stageHost())} />
    </div>
    <button class="button" type="button" disabled={!newHost.trim()} onclick={stageHost}>Add</button>
  </div>
  {#if data.hosts.length || adds.length}
    <div class="table-scroll">
      <table class="data-table fit">
        <thead><tr><th>Site</th><th>Added</th><th></th></tr></thead>
        <tbody>
          {#each adds as h (h)}
            <tr>
              <td>{h}</td><td class="muted">Will be added when you save</td>
              <td><button class="button button-secondary" type="button" onclick={() => (adds = adds.filter((x) => x !== h))}>Undo</button></td>
            </tr>
          {/each}
          {#each data.hosts as h (h.host)}
            <tr>
              <td>{h.host}{#if removes.includes(h.host)}<span class="pending">Will be removed when you save</span>{/if}</td><td>{when(Date.parse(h.addedAt))}</td>
              <td><button class="button button-secondary" type="button" onclick={() => (removes = flip(removes, h.host))}>{removes.includes(h.host) ? 'Undo' : 'Remove'}</button></td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
  <SaveBar count={siteCount} valid={siteValid} form="site-form" onrevert={revertSite} />
{:else}
  <h2 class="section-heading">Log</h2>
  <p><a class="button button-secondary export" href="/admin/log.csv" data-sveltekit-reload download>Export</a></p>
  {#if data.audit.length}
    <div class="table-scroll">
      <table class="data-table fit">
        <thead><tr><th>When</th><th class="wide">Who</th><th>Action</th><th class="wide">Account</th><th>Detail</th></tr></thead>
        <tbody>
          {#each data.audit as e (e.id)}
            {@const actor = e.actorName ?? (e.actorId === null ? 'The system' : `Deleted account #${e.actorId}`)}
            {@const account = e.accountName ?? (e.accountId === null ? '' : `Deleted account #${e.accountId}`)}
            <tr>
              <td>{when(e.at, true)}<span class="sub">{actor}{account ? ` → ${account}` : ''}</span></td>
              <td class="wide">{actor}</td>
              <td>{ACTION[e.action] ?? e.action}</td>
              <td class="wide">{account}</td>
              <td>{detailText(e.detail) || '—'}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    {#if data.olderBefore !== null}<p><a class="button button-secondary" href="?tab=log&before={data.olderBefore}">Older</a></p>{/if}
  {:else}<p class="muted">Nothing logged yet.</p>{/if}
{/if}
</div>

<style>
  /* Phone: Role and Sign-in move under the username so the table fits without sideways scroll. */
  .sub { display: none; color: var(--color-text-muted); font-size: 0.8rem; }
  @media (max-width: 640px) {
    .wide { display: none; }
    /* The site's phone rule (min-width 700px, no wrapping) is for wide tables; these four columns wrap instead. */
    table.data-table.fit { min-width: 0; }
    table.data-table.fit :is(th, td) { white-space: normal; }
    .sub { display: block; }
  }
  .muted { color: var(--color-text-muted); }
  .pending { display: block; color: var(--color-text-muted); font-size: 0.8rem; }
  .help { max-width: 40rem; margin-top: var(--space-2); }
  .export { margin: 0; min-height: 2.75rem; display: inline-flex; align-items: center; }
  .inline-form { display: flex; flex-wrap: wrap; align-items: end; gap: var(--space-2) var(--space-4); }
  .inline-form :global(.form-field) { margin-bottom: 0; }
  .invite-url { overflow-wrap: anywhere; }
  .notice { max-width: none; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); margin-top: var(--space-3); }
  h3 { margin-top: var(--space-5); }
</style>
