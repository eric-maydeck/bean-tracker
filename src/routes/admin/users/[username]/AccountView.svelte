<script lang="ts">
  import { enhance } from '$app/forms';
  import { page } from '$app/state';
  import SettingCard from '#lib/components/SettingCard.svelte';
  import SettingRow from '#lib/components/SettingRow.svelte';
  import VisibilityControls from '#lib/components/VisibilityControls.svelte';
  import { AUDIT_ACTION, auditDetailText } from '#lib/adminLabels.ts';
  import { formatInstant } from '#lib/localDate.ts';
  import { showToast } from '#lib/toast.svelte.ts';
  let { data, form } = $props();

  const ROLE = { owner: 'Owner', admin: 'Admin', user: 'User' } as const;
  const STATUS = { active: 'Active', disabled: 'Disabled', deleted: 'Deleted' } as const;
  const when = (ms: number, seconds = false) => formatInstant(new Date(ms).toISOString(), page.data.displayZone?.zone, page.data.dateFormat, seconds);
  const mb = (bytes: number) => (bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0);
  const deleted = $derived(data.status === 'deleted');
  const err = $derived(form && 'error' in form ? (form.error as string) : null);
  const resetUrl = $derived(form && 'resetUrl' in form ? (form.resetUrl as string) : null);

  let role = $state(data.role === 'admin' ? 'admin' : 'user');
  let visibility = $state<'public' | 'private'>(data.visibility === 'public' ? 'public' : 'private');
  let sections = $state([...data.publicSections]);
  const visValid = $derived(visibility === 'private' || sections.length > 0);
  let sizeLimitMb = $state(data.sizeLimitMb);
  let searchCap = $state(data.searchCap);
  let confirmName = $state('');

  // Toast the one-line result of each action; a reset link stays on the page because it shows once.
  const run: import('$app/forms').SubmitFunction = () => async ({ result, update }) => {
    await update({ reset: false });
    if (result.type === 'success' && result.data && 'done' in result.data) showToast(String(result.data.done));
  };
  const ask = (msg: string): import('$app/forms').SubmitFunction => (input) => (confirm(msg) ? run(input) : input.cancel());
  const who = (id: number | null, name: string | null) => name ?? (id === null ? 'The system' : `Deleted account #${id}`);
  const copy = async (text: string) => { await navigator.clipboard.writeText(text); showToast('Link copied.'); };
</script>

<svelte:head>
  <title>Bean Tracker - {data.username}</title>
</svelte:head>

<p><a href="/admin">Back to admin</a></p>
<h1>{data.displayName ?? data.username}</h1>
<p class="lead">{data.displayName ? `${data.username} · ` : ''}{ROLE[data.role as keyof typeof ROLE]} · {STATUS[data.status as keyof typeof STATUS]}{#if deleted && data.eraseAt}{' · '}Erases on {when(data.eraseAt)}{/if}</p>
{#if err}<p class="badge badge-urgent" role="alert">{err}</p>{/if}

<SettingCard title="Help" id="help">
  <SettingRow label={data.helpActive ? 'Help is on' : 'Help is off'}
    help={data.helpActive ? (data.helpUntil! > 8e15 ? 'No end date.' : `On until ${when(data.helpUntil!)}.`) : 'The person turns help on from their privacy settings.'} />
</SettingCard>

<SettingCard title="Access" id="access">
  {#if data.canMakeRole && !deleted}
    <form method="POST" action="?/role" use:enhance={run}>
      <SettingRow label="Role" for="role">
        <select id="role" name="role" class="ctl-select" bind:value={role}>
          <option value="user">User</option>
          <option value="admin">Admin</option>
        </select>
        <button class="button" type="submit" disabled={role === data.role}>Save</button>
      </SettingRow>
    </form>
  {/if}
  {#if deleted}
    <form method="POST" action="?/restore" use:enhance={run}>
      <SettingRow label="Restore" help="Brings the account back as it was, until it is erased.">
        <button class="button" type="submit">Restore</button>
      </SettingRow>
    </form>
  {:else}
    <form method="POST" action={data.status === 'disabled' ? '?/enable' : '?/disable'} use:enhance={run}>
      <SettingRow label={data.status === 'disabled' ? 'Enable' : 'Disable'} help={data.status === 'disabled' ? 'Lets the person sign in again.' : 'Signs the person out and blocks sign-in.'}>
        <button class="button button-secondary" type="submit">{data.status === 'disabled' ? 'Enable' : 'Disable'}</button>
      </SettingRow>
    </form>
    <form method="POST" action="?/delete" use:enhance={ask('Delete this account? You can restore it for 90 days.')}>
      <SettingRow label="Delete" help="Disables the account and erases it after 90 days. Download a copy first.">
        <a class="button button-secondary" href="/admin/users/{data.username}/export" data-sveltekit-reload download>Download first</a>
        <button class="button button-danger" type="submit">Delete</button>
      </SettingRow>
    </form>
  {/if}
  {#if deleted}
    <form method="POST" action="?/purge" use:enhance={ask('Erase everything now? This cannot be undone.')}>
      <SettingRow stack label="Erase now" help="Erases everything at once and cannot be undone. Type the username to confirm." for="confirm">
        <input id="confirm" name="confirm" bind:value={confirmName} autocomplete="off" placeholder={data.username} aria-label="Username to confirm" />
        <button class="button button-danger" type="submit" disabled={confirmName.trim().toLowerCase() !== data.username}>Erase now</button>
      </SettingRow>
    </form>
  {/if}
</SettingCard>

{#if !deleted}
  <SettingCard title="Sign-in" id="sign-in">
    <form method="POST" action="?/resetLink" use:enhance={run}>
      <SettingRow label="Reset link" help="A link the person uses to set a new password. Shown once.">
        <button class="button" type="submit">Make a reset link</button>
      </SettingRow>
    </form>
    {#if resetUrl}
      <p class="notice notice-fresh" role="status">Reset link (shown once): <code class="url">{resetUrl}</code>
        <button type="button" class="button button-secondary" onclick={() => copy(resetUrl)}>Copy</button></p>
    {/if}
    <form method="POST" action="?/mfaOff" use:enhance={ask('Remove the authenticator?')}>
      <SettingRow label="Authenticator" help={data.hasAuthenticator ? 'Two-step sign-in is on.' : 'Not set up.'}>
        <button class="button button-secondary" type="submit" disabled={!data.hasAuthenticator}>Remove authenticator</button>
      </SettingRow>
    </form>
    <form method="POST" action="?/discordUnlink" use:enhance={ask('Unlink Discord?')}>
      <SettingRow label="Discord" help={data.hasDiscord ? 'The person relinks it from their security settings.' : 'Not linked.'}>
        <button class="button button-secondary" type="submit" disabled={!data.hasDiscord}>Unlink Discord</button>
      </SettingRow>
    </form>
  </SettingCard>
{/if}

<SettingCard title="Data" id="data">
  <SettingRow label="Export" help="A zip with the database and images. Sign-in details are not included.">
    <a class="button button-secondary" href="/admin/users/{data.username}/export" data-sveltekit-reload download>Download</a>
  </SettingRow>
  {#if !deleted}
    <form method="POST" action="?/import" enctype="multipart/form-data" use:enhance={run}>
      <SettingRow label="Import a Bean Conqueror export" help="Pick Beanconqueror.zip. The size limit applies." for="import-file">
        <input id="import-file" type="file" name="file" accept=".zip" required />
        <button class="button" type="submit">Import</button>
      </SettingRow>
    </form>
  {/if}
</SettingCard>

{#if !deleted}
  <form method="POST" action="?/visibility" use:enhance={run}>
    <VisibilityControls bind:visibility bind:sections who={data.displayName ?? data.username} />
    <div class="form-actions"><button class="button button-solid button-success" type="submit" disabled={!visValid}>Save visibility</button></div>
  </form>
{/if}

<SettingCard title="Limits" id="limits">
  <form method="POST" action="?/limits" use:enhance={run}>
    <SettingRow label="Size limit (MB)" help="{mb(data.sizeBytes)} MB used." for="size-limit">
      <input id="size-limit" name="sizeLimitMb" type="number" min="50" max="100000" step="1" bind:value={sizeLimitMb} required />
    </SettingRow>
    <SettingRow label="Searches a month" help="0 turns bean search off." for="search-cap">
      <input id="search-cap" name="searchCap" type="number" min="0" max="10000" step="1" bind:value={searchCap} required />
      <button class="button" type="submit" disabled={deleted || (sizeLimitMb === data.sizeLimitMb && searchCap === data.searchCap)}>Save</button>
    </SettingRow>
  </form>
</SettingCard>

<h2 class="section-heading">Activity</h2>
{#if data.audit.length}
  <div class="table-scroll">
    <table class="data-table">
      <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Detail</th></tr></thead>
      <tbody>
        {#each data.audit as e (e.id)}
          <tr>
            <td>{when(e.at, true)}</td><td>{who(e.actorId, e.actorName)}</td><td>{AUDIT_ACTION[e.action] ?? e.action}</td><td>{auditDetailText(e.detail)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{:else}<p class="muted">Nothing logged yet.</p>{/if}

<style>
  .muted { color: var(--color-text-muted); }
  .url { overflow-wrap: anywhere; }
  .notice { max-width: none; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); margin: var(--space-3) 0; }
  .form-actions { margin-bottom: var(--space-4); }
  input[type='number'] { width: 8rem; }
</style>
