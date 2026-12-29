<script lang="ts">
  import { enhance } from '$app/forms';
  import { invalidateAll } from '$app/navigation';
  import { page } from '$app/state';
  import SettingCard from '#lib/components/SettingCard.svelte';
  import SettingRow from '#lib/components/SettingRow.svelte';
  import VisibilityControls, { VIS_SECTIONS } from '#lib/components/VisibilityControls.svelte';
  import { AUDIT_ACTION, auditDetailText } from '#lib/adminLabels.ts';
  import { importAdded, importSummary, keptNote } from '#lib/importSummary.ts';
  import { formatDay, formatInstant } from '#lib/localDate.ts';
  import { countText } from '#lib/bqExportRows.ts';
  import { showToast } from '#lib/toast.svelte.ts';
  import { copyText } from '#lib/copyLink.ts';
  import SaveBar from '../../SaveBar.svelte';
  import { equalButtons } from '../../equalButtons.ts';
  import '../../admin.css';
  let { data, form } = $props();

  const ROLE = { owner: 'Owner', admin: 'Admin', user: 'User' } as const;
  const STATUS = { active: 'Active', disabled: 'Disabled', deleted: 'Deleted' } as const;
  const when = (ms: number, seconds = false) => formatInstant(new Date(ms).toISOString(), page.data.displayZone?.zone, page.data.dateFormat, seconds);
  const mb = (bytes: number) => (bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0);
  const deleted = $derived(data.status === 'deleted');
  const full = $derived(data.mode === 'full');
  const view = $derived(data.mode === 'view');
  const editable = $derived(!view && !deleted); // role, visibility and limits can be staged
  const err = $derived(form && 'error' in form ? (form.error as string) : null);
  const resetUrl = $derived(form && 'resetUrl' in form ? (form.resetUrl as string) : null);
  // The counted part of a staged undo's text; gear isn't counted and waters are worded with it.
  const removes = (changes: Parameters<typeof importAdded>[0]) =>
    ([[changes.brews.new, 'brew'], [changes.beans.new, 'bean']] as const).map(([n, one]) => (n ? `${n} ${one}${n === 1 ? '' : 's'}, ` : '')).join('');
  const summary = $derived(form && 'changes' in form && form.changes ? importSummary(form.changes, 'auto' in form ? form.auto : null) : null);
  const note = $derived(form && 'kept' in form ? keptNote(form.kept) : null);
  const undone = $derived(form && 'undone' in form ? (form.undone as string[]) : null);

  // Staged edits: nothing is written until "Save changes".
  let role = $state(data.role === 'admin' ? 'admin' : 'user');
  let visibility = $state<'public' | 'private'>(data.visibility === 'public' ? 'public' : 'private');
  let sections = $state([...data.publicSections]);
  let sizeLimitMb = $state(data.sizeLimitMb);
  let searchCap = $state(data.searchCap);
  let confirmName = $state('');
  // Staged one-off changes ride in the same save: a lifecycle change, removing the authenticator, unlinking Discord, an import file.
  let act = $state<'' | 'disable' | 'enable' | 'delete' | 'restore' | 'purge'>('');
  let mfa = $state(false);
  let unlink = $state(false);
  let picked = $state<string | null>(null);
  let tooBig = $state(false);
  let fileEl = $state<HTMLInputElement>();
  let importMode = $state('own'); // for the staged file only
  let undos = $state<number[]>([]); // imports to undo
  const stagedUndos = $derived(undos.filter((id) => data.imports.some((i: { id: number }) => i.id === id)));
  const toggleUndo = (id: number) => { undos = undos.includes(id) ? undos.filter((x) => x !== id) : [...undos, id]; };
  const toggle = (a: typeof act) => { act = act === a ? '' : a; };
  const pick = (e: Event & { currentTarget: HTMLInputElement }) => {
    const f = e.currentTarget.files?.[0] ?? null;
    tooBig = (f?.size ?? 0) > 20 * 1024 * 1024; // the server drops bodies over 20 MB (MAX_UPLOAD_BYTES): stop them here
    if (tooBig) e.currentTarget.value = '';
    picked = f && !tooBig ? f.name : null;
  };
  const sameSections = $derived(sections.length === data.publicSections.length && sections.every((k) => data.publicSections.includes(k)));
  // How many edits are staged (visibility and its sections count as one).
  const count = $derived(
    view ? 0 : [
      editable && data.canMakeRole && role !== data.role, editable && (visibility !== data.visibility || !sameSections),
      editable && sizeLimitMb !== data.sizeLimitMb, editable && searchCap !== data.searchCap, act !== '', mfa, unlink, picked !== null
    ].filter(Boolean).length + stagedUndos.length
  );
  const limitsOk = $derived(Number.isInteger(sizeLimitMb) && sizeLimitMb >= 50 && sizeLimitMb <= 100000 && Number.isInteger(searchCap) && searchCap >= 0 && searchCap <= 10000);
  const valid = $derived(limitsOk && (visibility === 'private' || sections.length > 0));
  function revert() {
    role = data.role === 'admin' ? 'admin' : 'user';
    visibility = data.visibility === 'public' ? 'public' : 'private';
    sections = [...data.publicSections];
    sizeLimitMb = data.sizeLimitMb;
    searchCap = data.searchCap;
    act = ''; mfa = false; unlink = false; picked = null; tooBig = false; confirmName = ''; importMode = 'own'; undos = [];
    if (fileEl) fileEl.value = '';
  }
  const visText = $derived(
    data.visibility === 'public' ? `Public: ${VIS_SECTIONS.filter(([k]) => data.publicSections.includes(k)).map(([, l]) => l).join(', ') || 'no sections'}` : 'Private'
  );

  // Toast the one-line result of each action; a reset link stays on the page because it shows once.
  const run: import('$app/forms').SubmitFunction = () => async ({ result, update }) => {
    await update({ reset: false });
    if (result.type === 'success' && result.data && 'done' in result.data) showToast(String(result.data.done));
  };
  // The one save: staged values clear once it lands (the page's data now holds them); an erase redirects, so clear first or leaving asks.
  const runSave: import('$app/forms').SubmitFunction = () => async ({ result, update }) => {
    if (result.type === 'redirect') revert();
    await update({ reset: false });
    if (result.type === 'success') {
      act = ''; mfa = false; unlink = false; picked = null; confirmName = ''; importMode = 'own'; undos = [];
      if (fileEl) fileEl.value = '';
      if (result.data && 'done' in result.data) showToast(String(result.data.done));
    } else if (result.type === 'failure' && undos.length) await invalidateAll(); // an undo may have run before the refusal
  };
  const who = (id: number | null, name: string | null) => name ?? (id === null ? 'The system' : `Deleted account #${id}`);
  const copy = async (text: string) => { if ((await copyText(text)) === 'copied') showToast('Link copied.'); };
</script>

<svelte:head>
  <title>Bean Tracker - {data.username}</title>
</svelte:head>

<div class="admin acct" use:equalButtons>
  <p><a href="/admin">Back to admin</a></p>
  <h1>{data.displayName ?? data.username}</h1>
  <p class="lead">{data.displayName ? `${data.username} · ` : ''}{ROLE[data.role as keyof typeof ROLE]} · {STATUS[data.status as keyof typeof STATUS]}{#if deleted && data.eraseAt}{' · '}Erases on {when(data.eraseAt)}{/if}</p>
  {#if view}<p class="text-muted" role="note">You can view this account but not change it.</p>{/if}
  {#if err}<p class="badge badge-urgent" role="alert">{err}</p>{/if}

  <SettingCard title="Help" id="help">
    <SettingRow label={data.helpActive ? 'Help is on' : 'Help is off'}
      help={data.helpActive ? (data.helpUntil! > 8e15 ? 'No end date.' : `On until ${when(data.helpUntil!)}.`) : 'The person turns help on from their privacy settings.'} />
    <form method="POST" action="?/viewAs">
      <SettingRow label="View as {data.displayName ?? data.username}" help={data.viewAsBlocked ?? (data.viewAsAlerts ? "Help is off, so they'll get an alert that you viewed their account. Logged in the activity log." : 'Opens their account as they see it. Logged in the activity log.')}>
        <button class="button" type="submit" disabled={!!data.viewAsBlocked}>View as {data.displayName ?? data.username}</button>
      </SettingRow>
    </form>
  </SettingCard>

  <!-- Every staged change rides in this form's hidden fields; the visible controls are unnamed (or tied to it by `form`), and "Save all" submits it. -->
  {#if !view}
    <form id="save-form" method="POST" action="?/save" enctype="multipart/form-data" use:enhance={runSave}>
      {#if editable}
        {#if data.canMakeRole}<input type="hidden" name="role" value={role} />{/if}
        <input type="hidden" name="visibility" value={visibility} />
        {#each sections as s (s)}<input type="hidden" name="section" value={s} />{/each}
        <input type="hidden" name="sizeLimitMb" value={sizeLimitMb} />
        <input type="hidden" name="searchCap" value={searchCap} />
      {/if}
      {#if act}<input type="hidden" name="lifecycle" value={act} />{/if}
      {#if act === 'purge'}<input type="hidden" name="confirm" value={confirmName} />{/if}
      {#if mfa}<input type="hidden" name="mfaOff" value="1" />{/if}
      {#if unlink}<input type="hidden" name="discordUnlink" value="1" />{/if}
      {#each stagedUndos as id (id)}<input type="hidden" name="undoImport" value={id} />{/each}
    </form>
  {/if}

  {#if full}
    <SettingCard title="Access" id="access">
      {#if data.canMakeRole && !deleted}
        <SettingRow label="Role" for="role">
          <select id="role" class="ctl-select" bind:value={role}>
            <option value="user">User</option>
            <option value="admin">Admin</option>
          </select>
        </SettingRow>
      {/if}
      {#if deleted}
        <SettingRow label="Restore" help={act === 'restore' ? 'Will be restored when you save.' : 'Brings the account back as it was, until it is erased.'}>
          <button class="button" type="button" onclick={() => toggle('restore')}>{act === 'restore' ? 'Undo' : 'Restore'}</button>
        </SettingRow>
        <SettingRow stack label="Erase now" help={act === 'purge' ? 'Will be erased when you save.' : 'Erases everything at once and cannot be undone. Type the username to confirm.'} for="confirm">
          <input id="confirm" bind:value={confirmName} autocomplete="off" placeholder={data.username} aria-label="Username to confirm" disabled={act === 'purge'} />
          <button class="button button-danger" type="button" disabled={act !== 'purge' && confirmName.trim().toLowerCase() !== data.username} onclick={() => toggle('purge')}>{act === 'purge' ? 'Undo' : 'Erase now'}</button>
        </SettingRow>
      {:else}
        {@const flip = data.status === 'disabled' ? 'enable' : 'disable'}
        <SettingRow label={flip === 'enable' ? 'Enable' : 'Disable'} help={act === flip ? `Will be ${flip}d when you save.` : flip === 'enable' ? 'Lets the person sign in again.' : 'Signs the person out and blocks sign-in.'}>
          <button class="button button-secondary" type="button" onclick={() => toggle(flip)}>{act === flip ? 'Undo' : flip === 'enable' ? 'Enable' : 'Disable'}</button>
        </SettingRow>
        <SettingRow label="Delete" help={act === 'delete' ? 'Will be deleted when you save.' : 'Disables the account and erases it after 90 days. Download a copy first.'}>
          <a class="button button-secondary" href="/admin/users/{data.username}/export" data-sveltekit-reload download>Download first</a>
          <button class="button button-danger" type="button" onclick={() => toggle('delete')}>{act === 'delete' ? 'Undo' : 'Delete'}</button>
        </SettingRow>
      {/if}
    </SettingCard>
  {/if}

  {#if !deleted}
    <SettingCard title="Sign-in" id="sign-in">
      {#if full}
        <form method="POST" action="?/resetLink" use:enhance={run}>
          <SettingRow label="Reset link" help="A link the person uses to set a new password. Shown once.">
            <button class="button" type="submit">Create link</button>
          </SettingRow>
        </form>
        {#if resetUrl}
          <p class="notice notice-fresh" role="status">Reset link (shown once): <code class="url">{resetUrl}</code>
            <button type="button" class="button button-secondary" onclick={() => copy(resetUrl)}>Copy</button></p>
        {/if}
      {/if}
      {#if view}
        <SettingRow label="Password" help={data.hasPassword ? 'Set.' : 'Not set.'} />
        <SettingRow label="Authenticator" help={data.hasAuthenticator ? 'Two-step sign-in is on.' : 'Not set up.'} />
        <SettingRow label="Discord" help={data.hasDiscord ? 'Linked.' : 'Not linked.'} />
      {:else}
        <SettingRow label="Authenticator" help={mfa ? 'Will be removed when you save.' : data.hasAuthenticator ? 'Two-step sign-in is on.' : 'Not set up.'}>
          {#if full}<button class="button button-secondary" type="button" disabled={!data.hasAuthenticator} onclick={() => (mfa = !mfa)}>{mfa ? 'Undo' : 'Remove'}</button>{/if}
        </SettingRow>
        <SettingRow label="Discord" help={unlink ? 'Will be unlinked when you save.' : data.hasDiscord ? 'The person relinks it from their security settings.' : 'Not linked.'}>
          <button class="button button-secondary" type="button" disabled={!data.hasDiscord} onclick={() => (unlink = !unlink)}>{unlink ? 'Undo' : 'Unlink'}</button>
        </SettingRow>
      {/if}
    </SettingCard>
  {/if}

  <!-- The person's saved choices, as the Export to BQ page would download them; nothing is changed here. -->
  {#snippet bqRow(help: string, ready: boolean)}
    <SettingRow label="BQ export" {help}>
      {#if ready}<a class="button button-secondary" href="/admin/users/{data.username}/bq-export" aria-label="Download BQ export" data-sveltekit-reload download>Download</a>
      {:else}<button class="button button-secondary" type="button" aria-label="Download BQ export" disabled>Download</button>{/if}
    </SettingRow>
  {/snippet}
  {#if !view}
    <SettingCard title="Data" id="data">
      <SettingRow label="Download" help="A zip with the database and images. Sign-in details are not included.">
        <a class="button button-secondary" href="/admin/users/{data.username}/export" data-sveltekit-reload download>Download</a>
      </SettingRow>
      {#if data.bqExport}
        {#await data.bqExport}
          {@render bqRow('Reading the kept BQ export…', false)}
        {:then s}
          {@render bqRow(s ? `From the export made on ${formatDay(s.exportedAt.slice(0, 10), page.data.dateFormat)}: ${countText(s)}` : "The kept BQ export couldn't be read. The next import replaces it.", !!s && s.changes + s.newBeans > 0)}
        {/await}
      {:else}
        {@render bqRow('No BQ export yet. It appears after the next import.', false)}
      {/if}
      {#if undone}
        <div class="body">
          <div class="bq-result" role="status"><ul>{#each undone as line (line)}<li>{line}</li>{/each}</ul></div>
        </div>
      {/if}
    </SettingCard>
    {#if !deleted}
      <!-- The same picker and wording as the person's own Bean Conqueror page. -->
      <SettingCard title="Brew data (zip)" id="brew-data">
        <div class="body">
          <div class="bq-pick">
            <label class="button button-secondary bq-choose">
              Choose export
              <input class="sr-only" type="file" name="file" form="save-form" accept=".zip" bind:this={fileEl} onchange={pick} />
            </label>
            <span class="bq-file" class:text-muted={!picked}>{picked ? `${picked}: will be imported when you save` : 'No file chosen'}</span>
            {#if picked}<button class="button button-ghost" type="button" onclick={() => { picked = null; if (fileEl) fileEl.value = ''; }}>Undo</button>{/if}
          </div>
          {#if tooBig}<p class="badge badge-urgent">Over 20 MB: upload Beanconqueror.zip (the regular export, not the one with photos)</p>{/if}
          {#if summary}
            <div class="bq-result" role="status">
              {#if summary.headline}<p>{summary.headline}</p>{/if}
              {#if summary.lines.length || summary.waiting}<ul>{#each summary.lines as line (line)}<li>{line}</li>{/each}{#if summary.waiting}<li>{summary.waiting}</li>{/if}</ul>{/if}
              {#if note}<p>{note}</p>{/if}
            </div>
          {/if}
          <p class="text-muted">In Bean Conqueror: Settings → Export, then pick Beanconqueror.zip here. The size limit applies.</p>
        </div>
        <SettingRow label="Coffees" for="import-mode" disabled={picked === null}>
          <select id="import-mode" class="ctl-select" name="importMode" form="save-form" bind:value={importMode} disabled={picked === null}>
            <option value="own">Their setting ({data.reviewFirst ? 'review' : 'automatic'})</option>
            <option value="review">Leave for review</option>
            <option value="auto">Create automatically</option>
          </select>
        </SettingRow>
      </SettingCard>
      {#if data.imports.length}
        <SettingCard title="Imports" id="imports">
          {#each data.imports as i, n (i.id)}
            {@const staged = undos.includes(i.id)}
            <!-- Newest first: an undo keeps what a later, kept import added to. -->
            {@const newerKept = data.imports.slice(0, n).some((x: { id: number }) => !undos.includes(x.id))}
            {@const added = importAdded(i.changes).join(', ')}
            <SettingRow label={when(i.at)} help={!staged ? `${i.actor ?? 'Unknown'} · ${added || 'Nothing new'}`
              : `Will be undone when you save. ${added ? `Removes ${removes(i.changes)}the gear and waters it added, and the coffees made from them; coffees changed since are kept.${newerKept ? ' Undo newer imports first to remove everything.' : ''}` : 'It added no beans, brews or waters.'}`}>
              <button class="button imp-toggle {staged ? 'button-secondary' : 'button-danger'}" type="button" aria-label="{staged ? 'Keep' : 'Undo'} the import of {when(i.at)}"
                onclick={() => toggleUndo(i.id)}>{staged ? 'Keep' : 'Undo'}</button>
            </SettingRow>
          {/each}
        </SettingCard>
      {/if}
    {/if}
  {/if}

  {#if editable}
    <VisibilityControls bind:visibility bind:sections who={data.displayName ?? data.username} />
  {:else}
    <SettingCard title="Visibility" id="visibility">
      <SettingRow label="Who can see the site" help={visText} />
    </SettingCard>
  {/if}

  <SettingCard title="Limits" id="limits">
    {#if editable}
      <SettingRow label="Size limit (MB)" help="{mb(data.sizeBytes)} MB used." for="size-limit">
        <input id="size-limit" type="number" min="50" max="100000" step="1" bind:value={sizeLimitMb} required />
      </SettingRow>
      <SettingRow label="Searches a month" help="0 turns bean search off." for="search-cap">
        <input id="search-cap" type="number" min="0" max="10000" step="1" bind:value={searchCap} required />
      </SettingRow>
    {:else}
      <SettingRow label="Size limit" help="{mb(data.sizeBytes)} MB used of {data.sizeLimitMb} MB." />
      <SettingRow label="Searches a month" help={String(data.searchCap)} />
    {/if}
  </SettingCard>

  {#if !view}<SaveBar {count} {valid} form="save-form" onrevert={revert} />{/if}
</div>

<h2 class="section-heading">Activity</h2>
<p><a class="button button-secondary export" href="/admin/users/{data.username}/activity.csv" data-sveltekit-reload download>Export</a></p>
{#if data.audit.length}
  <div class="table-scroll">
    <table class="data-table">
      <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Detail</th></tr></thead>
      <tbody>
        {#each data.audit as e (e.id)}
          <tr>
            <td>{when(e.at, true)}</td><td>{who(e.actorId, e.actorName)}</td><td>{AUDIT_ACTION[e.action] ?? e.action}</td><td>{auditDetailText(e.detail) || '—'}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{:else}<p class="muted">Nothing logged yet.</p>{/if}

<style>
  /* The same readable column as the account settings pages. */
  .acct { max-width: 52rem; }
  .acct :global(.lead) { color: var(--color-text-muted); margin: 0 0 var(--space-5); }
  .acct :global(p.badge) { white-space: normal; max-width: 100%; border-radius: var(--radius); padding: 0.3rem 0.8rem; }
  .body { padding: var(--space-3) var(--space-4); }
  .bq-result { margin: var(--space-3) 0; }
  .bq-pick { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); }
  .bq-choose { position: relative; }
  .bq-choose:focus-within { outline: 2px solid var(--color-accent); outline-offset: 2px; }
  .bq-file { min-width: 0; overflow-wrap: anywhere; }
  .muted { color: var(--color-text-muted); }
  .url { overflow-wrap: anywhere; }
  .notice { max-width: none; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); margin: var(--space-3) 0; }
  input[type='number'] { width: 8rem; }
  .imp-toggle { width: 5rem; } /* Undo and Keep: the same size */
  .export { margin: 0; min-height: 2.75rem; display: inline-flex; align-items: center; }
</style>
