<script lang="ts">
  import { enhance } from '$app/forms';
  import { page } from '$app/state';
  import SettingCard from '#lib/components/SettingCard.svelte';
  import SettingRow from '#lib/components/SettingRow.svelte';
  let { data, form } = $props();
  const home = $derived(page.data.home);
  let mode = $state('delete');
  const ask = ({ cancel }: { cancel: () => void }) => { if (!confirm(mode === 'now' ? 'Delete everything now? This cannot be undone.' : 'Delete your account?')) cancel(); };
</script>

<svelte:head>
  <title>Bean Tracker - Your data</title>
</svelte:head>

<h1>Your data</h1>
<p class="lead">Take a copy of everything, or delete your account.</p>

<SettingCard title="Download" id="download">
  <SettingRow label="Download my data" help="A zip with your coffees and brews as spreadsheets (CSV), everything as JSON, your database, your images and your latest BQ export. Passwords and sign-in details are not included.">
    <a class="button button-secondary" href="{home}/account/data/export" data-sveltekit-reload download>Download</a>
  </SettingRow>
</SettingCard>

<SettingCard title="Delete my account" id="delete">
  {#if data.isOwner}
    <p class="del-form text-muted">The owner account can't be deleted here.</p>
  {:else if page.data.viewingAs}
    <p class="del-form viewas-note">Not available while viewing as someone.</p>
  {:else}
  <form method="POST" action="?/delete" use:enhance={ask} class="del-form">
    <p>Download your data first if you want a copy. An admin can restore a deleted account within 90 days if you ask. Delete now erases everything at once.</p>
    <fieldset class="del-choice">
      <legend>How</legend>
      <label><input type="radio" name="mode" value="delete" bind:group={mode} /> Delete (restorable for 90 days on request)</label>
      <label><input type="radio" name="mode" value="now" bind:group={mode} /> Delete now (erases everything, cannot be undone)</label>
    </fieldset>
    {#if data.hasPassword}
      <input type="text" name="username" value={data.username} autocomplete="username" hidden />
      <div class="form-field"><label for="del-pw">Your password</label><input id="del-pw" name="current" type="password" autocomplete="current-password" required /></div>
    {:else}
      <p class="text-muted">You sign in with Discord, so this needs a recent sign-in.</p>
    {/if}
    {#if form?.del}<p class="badge badge-urgent" role="alert">{form.del}</p>{/if}
    <button class="button button-danger" type="submit">{mode === 'now' ? 'Delete now' : 'Delete my account'}</button>
  </form>
  {/if}
</SettingCard>

<style>
  .del-form { padding: var(--space-3) var(--space-4); max-width: 32rem; }
  .del-choice { border: 0; padding: 0; margin: 0 0 var(--space-3); display: flex; flex-direction: column; gap: var(--space-2); }
  .del-choice legend { padding: 0; margin-bottom: var(--space-1); font-weight: 600; }
  .del-choice label { display: flex; align-items: center; gap: var(--space-2); }
  .button { margin: 0; min-height: 44px; display: inline-flex; align-items: center; }
</style>
